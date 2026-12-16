//! Entry point for CEF's bootstrapc.exe. The executable creates and owns
//! the sandbox information for the lifetime of this call (cef_sandbox_win.h).
#![cfg(target_os = "windows")]
include!("main.rs");

#[unsafe(no_mangle)]
pub extern "C" fn RunConsoleMain(
    _argc: i32,
    _argv: *mut *mut std::ffi::c_char,
    sandbox: *mut std::ffi::c_void,
    _version: *mut std::ffi::c_void,
) -> i32 {
    if sandbox.is_null() {
        return 1;
    }
    bark_chromium::desktop::bootstrap(sandbox);
    main();
    0
}
