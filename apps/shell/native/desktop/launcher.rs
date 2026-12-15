//! Keep the installed Windows browser and its Node shell off the console.
#![windows_subsystem = "windows"]
use std::{env, io, os::windows::process::CommandExt, process::Command};

fn main() -> io::Result<()> {
    let exe = env::current_exe()?;
    let app = exe.parent().expect("Bark directory");
    let mut launch = Command::new(app.join("node.exe"));
    launch.creation_flags(0x08000000).arg(app.join("main.mjs"));
    if let Some(address) = env::args_os().nth(1) {
        launch.arg(address);
    }
    launch.spawn()?;
    Ok(())
}
