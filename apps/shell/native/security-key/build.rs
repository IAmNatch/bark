fn main() {
    println!("cargo:rerun-if-changed=prompt.m");
    cc::Build::new()
        .file("prompt.m")
        .flag("-fobjc-arc")
        .compile("prompt");
    println!("cargo:rustc-link-lib=framework=AppKit");
}
