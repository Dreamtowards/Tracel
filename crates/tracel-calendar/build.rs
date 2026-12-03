use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::PathBuf;

const KEYS: [&str; 2] = ["TRACEL_GOOGLE_CLIENT_ID", "TRACEL_GOOGLE_CLIENT_SECRET"];

fn parse_dotenv(contents: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let stripped = contents.strip_prefix('\u{feff}').unwrap_or(contents);
    for raw_line in stripped.lines() {
        let mut line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(rest) = line.strip_prefix("export ") {
            line = rest.trim_start();
        }
        let Some((raw_key, raw_val)) = line.split_once('=') else {
            continue;
        };
        let key = raw_key.trim();
        if key.is_empty() {
            continue;
        }
        let val = unquote_dotenv_value(raw_val.trim());
        let cleaned = val.replace(['\r', '\n'], "").trim().to_string();
        if !cleaned.is_empty() {
            map.insert(key.to_string(), cleaned);
        }
    }
    map
}

fn unquote_dotenv_value(val: &str) -> &str {
    if val.len() >= 2
        && ((val.starts_with('"') && val.ends_with('"'))
            || (val.starts_with('\'') && val.ends_with('\'')))
    {
        &val[1..val.len() - 1]
    } else {
        val
    }
}

fn load_dotenv_map(path: &PathBuf) -> HashMap<String, String> {
    fs::read_to_string(path)
        .map(|s| parse_dotenv(&s))
        .unwrap_or_default()
}

fn main() {
    for key in KEYS {
        println!("cargo:rerun-if-env-changed={key}");
    }

    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap_or_default());
    let repo_root = manifest_dir.join("..").join("..");
    let env_local_path = repo_root.join(".env.local");
    let env_path = repo_root.join(".env");

    println!("cargo:rerun-if-changed={}", env_local_path.display());
    println!("cargo:rerun-if-changed={}", env_path.display());

    let env_local = load_dotenv_map(&env_local_path);
    let env_file = load_dotenv_map(&env_path);

    for key in KEYS {
        let resolved = env::var(key)
            .ok()
            .map(|v| v.replace(['\r', '\n'], "").trim().to_string())
            .filter(|v| !v.is_empty())
            .or_else(|| env_local.get(key).cloned())
            .or_else(|| env_file.get(key).cloned());

        if let Some(value) = resolved {
            if !value.is_empty() {
                println!("cargo:rustc-env={key}={value}");
            }
        }
    }
}
