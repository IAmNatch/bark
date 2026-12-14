//! A Chromium helper process of Bark.app: a renderer, the GPU process, a utility such as the network
//! service, as Chromium asks for each with `--type=…`.
//!
//! It runs from `Contents/Frameworks/bark-rune Helper (…).app/Contents/MacOS`, as CEF lays an app out on
//! macOS: it enters the sandbox first, before it loads anything (`libcef_sandbox.dylib`), then loads the
//! framework three folders up, beside the helper bundles, and hands the process to Chromium. The browser
//! process (`bark-rune`) does everything Bark adds to Chromium, so a helper passes no app of its own.

use cef::{args::Args, library_loader::LibraryLoader, sandbox::Sandbox};

fn main() {
    let args = Args::new();
    let mut sandbox = Sandbox::new();
    sandbox.initialize(args.as_main_args());
    let Ok(exe) = std::env::current_exe() else {
        std::process::exit(1);
    };
    let loader = LibraryLoader::new(&exe, true);
    if !loader.load() {
        std::process::exit(1);
    }
    let _ = cef::api_hash(cef::sys::CEF_API_VERSION_LAST, 0);
    let code = cef::execute_process(
        Some(args.as_main_args()),
        None::<&mut cef::App>,
        std::ptr::null_mut(),
    );
    drop(loader);
    drop(sandbox);
    std::process::exit(code);
}
