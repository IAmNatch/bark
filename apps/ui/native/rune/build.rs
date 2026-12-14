use std::{env, process::Command};

fn main() {
    let dir = env::var("OUT_DIR").unwrap();
    let assets = "../../src/glyphs";
    println!("cargo:rerun-if-changed={assets}");
    let mut glyphs = std::collections::BTreeMap::new();
    for file in std::fs::read_dir(assets).unwrap() {
        let path = file.unwrap().path();
        if path.extension().is_some_and(|ext| ext == "svg") {
            glyphs.insert(
                path.file_stem().unwrap().to_string_lossy().to_string(),
                std::fs::read_to_string(path).unwrap(),
            );
        }
    }
    let mut source = String::from("fn glyph(name:&str)->&'static str { match name {");
    for (name, svg) in glyphs {
        source.push_str(&format!("{name:?}=>{svg:?},"));
    }
    source.push_str(r#"_=>""}}"#);
    std::fs::write(format!("{dir}/glyphs.rs"), source).unwrap();
    // Expose only the icon variants shipped with this build, never a path
    // supplied by a page or a mod.
    let icons = "../../public/app-icons";
    println!("cargo:rerun-if-changed={icons}");
    let paths = std::fs::read_dir(icons)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "webp"))
        .collect::<std::collections::BTreeSet<_>>();
    let mut source = String::from("fn bundled(src:&str)->Option<&'static [u8]> { match src {");
    for path in paths {
        let name = path.file_name().unwrap().to_str().unwrap();
        let file = path.canonicalize().unwrap();
        source.push_str(&format!(
            "\"./app-icons/{name}\" => Some(include_bytes!({file:?})),"
        ));
    }
    source.push_str("_=>None}}");
    std::fs::write(format!("{dir}/app_icons.rs"), source).unwrap();
    let webkit = "../../../shell/native/webkit.swift";
    println!("cargo:rerun-if-changed={webkit}");
    println!("cargo:rerun-if-changed=Window.swift");
    println!("cargo:rerun-if-changed=Intro.swift");
    println!("cargo:rerun-if-changed=body.svg");
    println!("cargo:rerun-if-changed=../../../../assets/brand/mark-color.svg");
    println!("cargo:rerun-if-changed=Toast.swift");
    println!("cargo:rerun-if-changed=Popups.swift");
    println!("cargo:rerun-if-changed=Surface.swift");
    println!("cargo:rerun-if-changed=Frames.swift");
    println!("cargo:rerun-if-changed=Desktop.swift");
    println!("cargo:rerun-if-changed=PageEngine.swift");
    println!("cargo:rerun-if-changed=Reader.swift");
    println!("cargo:rerun-if-changed=Agent.swift");
    println!("cargo:rerun-if-changed=Menu.swift");
    println!("cargo:rerun-if-changed=Pointer.swift");
    // The Swift half is built for the arch the Rust half is, and for the oldest macOS Bark runs on
    // (`MACOSX_DEPLOYMENT_TARGET`, as `scripts/rune.ts` sets it), not only the Mac that builds it.
    println!("cargo:rerun-if-env-changed=MACOSX_DEPLOYMENT_TARGET");
    let arch = match env::var("CARGO_CFG_TARGET_ARCH").unwrap().as_str() {
        "aarch64" => "arm64".to_string(),
        other => other.to_string(),
    };
    let minimum = env::var("MACOSX_DEPLOYMENT_TARGET").unwrap_or_else(|_| "13.0".into());
    let target = format!("{arch}-apple-macos{minimum}");
    let status = Command::new("swiftc")
        .args([
            "-emit-library",
            "-O",
            "-target",
            &target,
            webkit,
            "Window.swift",
            "Intro.swift",
            "Toast.swift",
            "Surface.swift",
            "Frames.swift",
            "Popups.swift",
            "Desktop.swift",
            "PageEngine.swift",
            "Reader.swift",
            "Agent.swift",
            "Menu.swift",
            "Pointer.swift",
            "-D",
            "RUNE",
            "-o",
            &format!("{dir}/libBarkWebKit.dylib"),
        ])
        .status()
        .expect("Bark Rune needs the macOS Swift toolchain");
    assert!(status.success());
    println!("cargo:rustc-link-search=native={dir}");
    println!("cargo:rustc-link-lib=dylib=BarkWebKit");
}
