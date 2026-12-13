use authenticator::{
    authenticatorservice::{RegisterArgs, SignArgs},
    ctap2::server::{
        AuthenticationExtensionsClientInputs, PublicKeyCredentialDescriptor,
        PublicKeyCredentialParameters, PublicKeyCredentialUserEntity, RelyingParty,
        ResidentKeyRequirement, UserVerificationRequirement,
    },
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use url::Url;

// Only the engine supplies origin. The entire nested request is untrusted page input.
#[derive(Deserialize)]
pub struct Envelope {
    pub origin: String,
    pub request: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    rp_id: Option<String>,
    challenge: String,
    verification: String,
    ids: Vec<String>,
    other: bool,
    #[serde(flatten)]
    operation: Operation,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Operation {
    Get {
        appid: Option<String>,
    },
    Create {
        user: String,
        name: String,
        display: String,
        algorithms: Vec<i32>,
        resident: String,
        properties: bool,
    },
}

pub enum Action {
    Get(SignArgs),
    Create(RegisterArgs),
}

pub struct Ceremony {
    pub action: Action,
    pub client_data: String,
    pub other: bool,
}

// A parent domain is eligible only inside the same registrable domain, including private suffixes.
fn permitted(host: &str, rp: &str) -> bool {
    !rp.is_empty()
        && !rp.starts_with('.')
        && !rp.ends_with('.')
        && (rp == host || (host.ends_with(&format!(".{rp}")) && psl::domain_str(rp).is_some()))
}

pub fn prepare(input: &Envelope) -> Option<Ceremony> {
    let origin = Url::parse(&input.origin).ok()?;
    let host = origin.domain()?;
    if origin.scheme() != "https" || origin.origin().ascii_serialization() != input.origin {
        return None;
    }
    let req: Request = serde_json::from_str(&input.request).ok()?;
    let rp = req.rp_id.as_deref().unwrap_or(host).to_ascii_lowercase();
    if !permitted(host, &rp) || B64.decode(&req.challenge).ok()?.is_empty() {
        return None;
    }
    let verification = match req.verification.as_str() {
        "required" => UserVerificationRequirement::Required,
        "preferred" => UserVerificationRequirement::Preferred,
        "discouraged" => UserVerificationRequirement::Discouraged,
        _ => return None,
    };
    let descriptors = req
        .ids
        .iter()
        .map(|value| {
            let id = B64.decode(value).ok()?;
            (!id.is_empty()).then_some(PublicKeyCredentialDescriptor {
                id,
                transports: vec![],
            })
        })
        .collect::<Option<Vec<_>>>()?;
    let kind = match req.operation {
        Operation::Get { .. } => "get",
        Operation::Create { .. } => "create",
    };
    // WebAuthn's limited verification algorithm expects these fields in this order.
    let client_data = format!(
        r#"{{"type":"webauthn.{}","challenge":"{}","origin":{},"crossOrigin":false}}"#,
        kind,
        req.challenge,
        serde_json::to_string(&input.origin).ok()?
    );
    let client_data_hash = Sha256::digest(client_data.as_bytes()).into();
    let action = match req.operation {
        Operation::Get { appid } => {
            if let Some(id) = &appid {
                let url = Url::parse(id).ok()?;
                if url.scheme() != "https" || !permitted(host, url.domain()?) {
                    return None;
                }
            }
            Action::Get(SignArgs {
                client_data_hash,
                origin: input.origin.clone(),
                relying_party_id: rp,
                allow_list: descriptors,
                user_verification_req: verification,
                user_presence_req: true,
                extensions: AuthenticationExtensionsClientInputs {
                    app_id: appid,
                    ..Default::default()
                },
                pin: None,
                use_ctap1_fallback: false,
            })
        }
        Operation::Create {
            user,
            name,
            display,
            algorithms,
            resident,
            properties,
        } => {
            let id = B64.decode(user).ok()?;
            let params: Vec<_> = algorithms
                .into_iter()
                .filter_map(|alg| PublicKeyCredentialParameters::try_from(alg).ok())
                .collect();
            if !(1..=64).contains(&id.len()) || params.is_empty() {
                return None;
            }
            Action::Create(RegisterArgs {
                client_data_hash,
                origin: input.origin.clone(),
                relying_party: RelyingParty::from(rp),
                user: PublicKeyCredentialUserEntity {
                    id,
                    name: Some(name),
                    display_name: Some(display),
                },
                pub_cred_params: params,
                exclude_list: descriptors,
                user_verification_req: verification,
                resident_key_req: match resident.as_str() {
                    "required" => ResidentKeyRequirement::Required,
                    "preferred" => ResidentKeyRequirement::Preferred,
                    "discouraged" => ResidentKeyRequirement::Discouraged,
                    _ => return None,
                },
                extensions: AuthenticationExtensionsClientInputs {
                    cred_props: properties.then_some(true),
                    ..Default::default()
                },
                pin: None,
                use_ctap1_fallback: false,
            })
        }
    };
    Some(Ceremony {
        action,
        client_data: B64.encode(client_data),
        other: req.other,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn get(origin: &str, rp: &str, appid: Option<&str>) -> Option<Ceremony> {
        prepare(&Envelope {
            origin: origin.into(),
            request: json!({"op":"get","rpId":rp,"challenge":"-_8","verification":"required",
                "ids":["AQID"],"other":false,"appid":appid,"origin":"https://untrusted.example"})
            .to_string(),
        })
    }

    #[test]
    fn aws_assertion_binds_exact_engine_origin_and_keeps_user_verification() {
        let origin = "https://us-east-1.signin.aws.amazon.com";
        let req = get(origin, "amazon.com", Some("https://signin.aws.amazon.com")).unwrap();
        let Action::Get(args) = req.action else {
            panic!()
        };
        assert_eq!(args.relying_party_id, "amazon.com");
        assert_eq!(args.allow_list[0].id, [1, 2, 3]);
        assert_eq!(
            args.user_verification_req,
            UserVerificationRequirement::Required
        );
        assert!(args.user_presence_req);
        let data = B64.decode(req.client_data).unwrap();
        assert_eq!(
            std::str::from_utf8(&data).unwrap(),
            r#"{"type":"webauthn.get","challenge":"-_8","origin":"https://us-east-1.signin.aws.amazon.com","crossOrigin":false}"#
        );
        assert_eq!(args.client_data_hash[..], Sha256::digest(data)[..]);
    }

    #[test]
    fn invalid_sites_never_reach_device_discovery() {
        for (origin, rp) in [
            ("http://example.org", "example.org"),
            ("https://example.org.attacker.com", "example.org"),
            ("https://notexample.org", "example.org"),
            ("https://test.github.io", "github.io"),
            ("https://shop.co.uk", "co.uk"),
            ("https://test.example", "example"),
            ("https://127.0.0.1", "127.0.0.1"),
            ("https://example.com@evil.org", "evil.org"),
        ] {
            assert!(get(origin, rp, None).is_none(), "{origin} {rp}");
        }
        assert!(get(
            "https://example.org",
            "example.org",
            Some("https://other.example")
        )
        .is_none());
    }

    #[test]
    fn registration_preserves_exclusions_and_resident_key_policy() {
        let req = prepare(&Envelope {
            origin: "https://login.example.org:8443".into(),
            request:
                json!({"op":"create","challenge":"AQID","verification":"preferred","ids":["_w"],
                "user":"YWJj","name":"me","display":"Me","algorithms":[-7,-257],
                "resident":"required","properties":true,"other":true})
                .to_string(),
        })
        .unwrap();
        let Action::Create(args) = req.action else {
            panic!()
        };
        assert_eq!(args.relying_party.id, "login.example.org");
        assert_eq!(args.user.id, b"abc");
        assert_eq!(args.exclude_list[0].id, [255]);
        assert_eq!(args.resident_key_req, ResidentKeyRequirement::Required);
        assert_eq!(args.pub_cred_params.len(), 2);
        assert_eq!(args.extensions.cred_props, Some(true));
    }
}
