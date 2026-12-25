use std::process::Command;
fn main() {
    if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("wasm32") {
        return;
    }
    for path in [
        "../cli/help.mjs",
        "../src/domain",
        "../src/gui-mcp.js",
        "../src/layouts.json",
        "../src/formats.js",
        "metadata.mjs",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let status = Command::new("node")
        .arg("metadata.mjs")
        .status()
        .expect("Node is required to generate CLI metadata");
    assert!(status.success());
}
