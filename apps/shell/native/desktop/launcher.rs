//! Keep the installed Windows browser and its shell off the console.
#![windows_subsystem = "windows"]
use std::{env, io, os::windows::process::CommandExt, process::Command};

fn main() -> io::Result<()> {
    let exe = env::current_exe()?;
    let app = exe.parent().expect("Bark directory");
    // The shell, compiled ahead of time with Bun (`scripts/rune.ts`), started with no console window.
    let mut launch = Command::new(app.join("bark-shell.exe"));
    launch.creation_flags(0x08000000);
    if let Some(address) = env::args_os().nth(1) {
        launch.arg(address);
    }
    launch.spawn()?;
    Ok(())
}
