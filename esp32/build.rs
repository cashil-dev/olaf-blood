use std::{env, fs, path::Path};

fn required(name: &str) -> String {
    println!("cargo:rerun-if-env-changed={name}");
    env::var(name).unwrap_or_else(|_| panic!("set {name}"))
}

fn between<'a>(text: &'a str, start: &str, end: &str) -> &'a str {
    let from = text.find(start).unwrap_or_else(|| panic!("no {start}")) + start.len();
    let rest = &text[from..];
    &rest[..rest.find(end).unwrap_or_else(|| panic!("no {end}"))]
}

fn main() {
    let object = required("OLAF_BLOOD_OBJECT");
    let header = required("OLAF_FP_REF_MEM");
    required("OLAF_SELFTEST_AUDIO");
    println!("cargo:rerun-if-changed={object}");
    println!("cargo:rerun-if-changed={header}");
    println!("cargo:rustc-link-arg={object}");
    let text = fs::read_to_string(&header).expect("the reference header");
    let fingerprints = between(&text, "olaf_db_mem_fps[] = {", "};");
    let id = between(&text, "olaf_db_mem_audio_id     = ", ";");
    let path = between(&text, "olaf_db_mem_audio_path      = ", ";");
    let source = format!(
        "static FINGERPRINTS: &[u64] = &[{fingerprints}];\nconst ID: u32 = {id};\nconst PATH: &str = {path};\n"
    );
    let out = env::var("OUT_DIR").expect("OUT_DIR");
    fs::write(Path::new(&out).join("reference.rs"), source).expect("write reference.rs");
}
