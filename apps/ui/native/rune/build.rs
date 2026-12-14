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
    println!("cargo:rerun-if-changed=Chromium.swift");
    let status = Command::new("swiftc")
        .args([
            "-emit-library",
            "-O",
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
            "Chromium.swift",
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
