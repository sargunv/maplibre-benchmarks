use std::{env, path::Path, process::Command};

fn main() {
    let metadata = Command::new(env::var_os("CARGO").unwrap())
        .args([
            "metadata",
            "--format-version=1",
            "--locked",
            "--offline",
            "--filter-platform",
            &env::var("TARGET").unwrap(),
        ])
        .output()
        .unwrap();
    assert!(
        metadata.status.success(),
        "{}",
        String::from_utf8_lossy(&metadata.stderr)
    );
    let info: serde_json::Value = serde_json::from_slice(&metadata.stdout).unwrap();
    let package = info["packages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["name"] == "mln-rs-c")
        .unwrap();
    let include = Path::new(package["manifest_path"].as_str().unwrap())
        .parent()
        .unwrap()
        .join("include");
    let file = "harnesses/mln/0.0.26/adapter.c";
    println!("cargo:rerun-if-changed={file}");
    println!("cargo:rerun-if-changed=Cargo.lock");
    let mut build = cc::Build::new();
    build
        .file(file)
        .include(&include)
        .define("MLN_STATIC", None);
    build.compiler("clang").flag("-std=c2x");
    build.compile("adapter");
    println!("cargo:metadata=include={}", include.display());
}
