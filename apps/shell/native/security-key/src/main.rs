// One ceremony per process. AppKit runs on the main thread and authenticator-rs owns USB and CTAP.
mod request;

use authenticator::{
    authenticatorservice::{AuthenticatorService, RegisterArgs, SignArgs},
    ctap2::{
        attestation::{AuthenticatorData, AuthenticatorDataFlags},
        server::{RelyingParty, UserVerificationRequirement},
    },
    errors::AuthenticatorError,
    statecallback::StateCallback,
    Pin, PinError, RegisterResult, SignResult, StatusPinUv, StatusUpdate,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use request::{Action, Envelope};
use serde_json::{json, Value};
use std::{
    ffi::{c_char, CStr, CString},
    io::{self, Read},
    sync::mpsc::{channel, RecvTimeoutError, Sender},
    time::Duration,
};
use zeroize::Zeroizing;

extern "C" {
    fn chooseKey(origin: *const c_char, create: bool, other: bool) -> i32;
    fn waitForKey() -> bool;
    fn readPIN(buffer: *mut c_char, size: usize, attempts: i32) -> bool;
    fn selectAccount(labels: *const c_char) -> i32;
    fn keyError(message: *const c_char);
}

fn pin(attempts: i32) -> Option<Pin> {
    let mut buffer = Zeroizing::new([0u8; 64]);
    // The secure field writes at most size bytes, including the terminating NUL.
    if !unsafe { readPIN(buffer.as_mut_ptr().cast(), buffer.len(), attempts) } {
        return None;
    }
    Some(Pin::new(
        CStr::from_bytes_until_nul(&*buffer).ok()?.to_str().ok()?,
    ))
}

fn status(update: StatusUpdate) -> Option<()> {
    match update {
        StatusUpdate::PinUvError(StatusPinUv::PinRequired(tx)) => tx.send(pin(-1)?).ok(),
        StatusUpdate::PinUvError(StatusPinUv::InvalidPin(tx, left)) => {
            tx.send(pin(left.map(i32::from).unwrap_or(-2))?).ok()
        }
        StatusUpdate::SelectResultNotice(tx, users) => {
            let names: Vec<_> = users
                .into_iter()
                .map(|user| {
                    user.name
                        .or(user.display_name)
                        .unwrap_or_else(|| "Passkey".into())
                })
                .collect();
            let labels = CString::new(serde_json::to_string(&names).ok()?).ok()?;
            let index = usize::try_from(unsafe { selectAccount(labels.as_ptr()) }).ok()?;
            tx.send(Some(index)).ok()
        }
        _ => Some(()),
    }
}

fn check_data(
    data: &AuthenticatorData,
    rp: &str,
    verification: UserVerificationRequirement,
) -> Option<()> {
    let mut required = AuthenticatorDataFlags::USER_PRESENT;
    if verification == UserVerificationRequirement::Required {
        required |= AuthenticatorDataFlags::USER_VERIFIED;
    }
    (data.rp_id_hash == RelyingParty::from(rp).hash() && data.flags.contains(required))
        .then_some(())
}

fn assertion(result: SignResult, args: &SignArgs) -> Option<Value> {
    let a = result.assertion;
    let rp = if result.extensions.app_id == Some(true) {
        args.extensions.app_id.as_ref()?
    } else {
        &args.relying_party_id
    };
    check_data(&a.auth_data, rp, args.user_verification_req)?;
    let id = match (&a.credentials, &args.allow_list[..]) {
        (None, [only]) => &only.id,
        (Some(c), []) if a.user.is_some() => &c.id,
        (Some(c), allowed) if allowed.iter().any(|entry| entry.id == c.id) => &c.id,
        _ => return None,
    };
    let mut extensions = json!({});
    if let Some(used) = result.extensions.app_id {
        extensions["appid"] = json!(used);
    }
    Some(json!({
        "id": B64.encode(id), "extensions": extensions,
        "response": {
            "authenticatorData": B64.encode(a.auth_data.to_vec()),
            "signature": B64.encode(a.signature),
            "userHandle": a.user.map(|user| B64.encode(user.id)),
        }
    }))
}

fn registration(mut result: RegisterResult, args: &RegisterArgs) -> Option<Value> {
    // Don't disclose device-identifying attestation to a website.
    result.att_obj.anonymize();
    let data = &result.att_obj.auth_data;
    check_data(data, &args.relying_party.id, args.user_verification_req)?;
    let credential = data.credential_data.as_ref()?;
    let key = &credential.credential_public_key;
    if !args
        .pub_cred_params
        .iter()
        .any(|param| param.alg == key.alg)
    {
        return None;
    }
    let mut extensions = json!({});
    if let Some(props) = result.extensions.cred_props {
        extensions["credProps"] = json!({"rk": props.rk});
    }
    Some(json!({
        "id": B64.encode(&credential.credential_id), "extensions": extensions,
        "response": {
            "authenticatorData": B64.encode(data.to_vec()),
            "attestationObject": B64.encode(serde_cbor::to_vec(&result.att_obj).ok()?),
            "publicKeyAlgorithm": key.alg as i32,
            "publicKey": key.der_spki().ok().map(|key| B64.encode(key)),
            "transports": ["usb"]
        }
    }))
}

type Reply = Result<Value, AuthenticatorError>;

fn callback<T: Send + 'static>(
    tx: Sender<Reply>,
    convert: impl FnOnce(T) -> Option<Value> + Send + 'static,
) -> StateCallback<Result<T, AuthenticatorError>> {
    StateCallback::new(Box::new(move |result: Result<T, AuthenticatorError>| {
        let _ = tx.send(result.and_then(|v| convert(v).ok_or(AuthenticatorError::Platform)));
    }))
}

const LIMIT: u64 = 120_000;

fn run() -> Option<Value> {
    let input: Envelope = serde_json::from_reader(io::stdin().take(1024 * 1024)).ok()?;
    let Some(request) = request::prepare(&input) else {
        return Some(json!("native"));
    };
    let origin = CString::new(input.origin).ok()?;
    match unsafe {
        chooseKey(
            origin.as_ptr(),
            matches!(request.action, Action::Create(_)),
            request.other,
        )
    } {
        1 => (),
        2 => return Some(json!("native")),
        _ => return None,
    }
    let mut service = AuthenticatorService::new().ok()?;
    service.add_u2f_usb_hid_platform_transports();
    let (updates, events) = channel();
    let (tx, rx) = channel();
    match request.action {
        Action::Get(args) => service.sign(
            LIMIT,
            args.clone(),
            updates,
            callback(tx, move |v| assertion(v, &args)),
        ),
        Action::Create(args) => service.register(
            LIMIT,
            args.clone(),
            updates,
            callback(tx, move |v| registration(v, &args)),
        ),
    }
    .ok()?;
    while unsafe { waitForKey() } {
        while let Ok(update) = events.try_recv() {
            status(update)?;
        }
        // Status notifications and completion use separate channels. Handle terminal PIN
        // errors here so a fast completion cannot race the message explaining the failure.
        let result = match rx.recv_timeout(Duration::from_millis(20)) {
            Ok(result) => result,
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => return None,
        };
        return match result {
            Ok(mut reply) => {
                reply["response"]["clientDataJSON"] = json!(request.client_data);
                Some(reply)
            }
            Err(AuthenticatorError::CredentialExcluded) => Some(json!("excluded")),
            Err(AuthenticatorError::PinError(error)) => {
                let message = match error {
                    PinError::PinAuthBlocked => {
                        c"Unplug the security key and reconnect it before trying again."
                    }
                    PinError::PinBlocked => c"The security key PIN is locked.",
                    PinError::PinNotSet => {
                        c"Set up a PIN on your security key before using it on this site."
                    }
                    _ => return None,
                };
                unsafe { keyError(message.as_ptr()) };
                None
            }
            Err(_) => None,
        };
    }
    None
}

fn main() {
    println!("{}", run().unwrap_or(Value::Null));
}

#[cfg(test)]
mod tests {
    use super::*;
    use authenticator::crypto::{
        COSEAlgorithm, COSEEC2Key, COSEKey, COSEKeyType, Curve, PinUvAuthProtocol,
    };

    #[test]
    fn rejects_wrong_site_missing_presence_or_missing_required_verification() {
        let input = Envelope {
            origin: "https://login.example.org".into(),
            request: json!({"op":"get","challenge":"AQID","ids":["_w"],"verification":"required","other":false}).to_string()
        };
        let Action::Get(args) = request::prepare(&input).unwrap().action else {
            panic!()
        };
        let reply = |site: &str, flags| {
            let hash = RelyingParty::from(site).hash();
            let mut result =
                SignResult::from_ctap1(&[1, 0, 0, 0, 1, 1, 2, 3], &hash, &args.allow_list[0])
                    .unwrap();
            result.assertion.auth_data.flags = flags;
            assertion(result, &args)
        };
        let present = AuthenticatorDataFlags::USER_PRESENT;
        let verified = AuthenticatorDataFlags::USER_VERIFIED;
        assert!(reply("login.example.org", present).is_none());
        assert!(reply("login.example.org", verified).is_none());
        assert!(reply("other.example.org", present | verified).is_none());
        let signed = reply("login.example.org", present | verified).unwrap();
        assert_eq!(signed["id"], "_w");
        assert_eq!(signed["response"]["signature"], "AQID");
    }

    #[test]
    fn security_key_pin_protocols_can_negotiate_a_shared_secret() {
        // Standard P-256 generator point stands in for the authenticator's public key.
        let point = B64.decode("BGsX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKWT-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU").unwrap();
        let peer = COSEKey {
            alg: COSEAlgorithm::ECDH_ES_HKDF256,
            key: COSEKeyType::EC2(
                COSEEC2Key::from_sec1_uncompressed(Curve::SECP256R1, &point).unwrap(),
            ),
        };
        for version in [1, 2] {
            PinUvAuthProtocol::from_id(version)
                .unwrap()
                .encapsulate(&peer)
                .unwrap();
        }
    }
}
