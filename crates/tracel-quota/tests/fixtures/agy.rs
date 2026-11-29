// Compile explicitly with rustc for process-level adapter smoke tests. Never accesses accounts.
fn main() {
    assert_eq!(std::env::var("AGY_CLI_DISABLE_AUTO_UPDATE").as_deref(),Ok("true"));
    assert!(std::env::current_dir().unwrap().file_name().unwrap().to_string_lossy().starts_with("tracel-agy-"));
    let args:Vec<_>=std::env::args().skip(1).collect();
    let mode=std::env::var("TRACEL_AGY_FIXTURE_MODE").unwrap_or_default();
    if args==["--version"] {
        println!("{}",if mode=="old"{"1.1.10"}else{"1.2.2"}); return;
    }
    assert_ne!(mode,"old","old CLI must never execute /usage");
    assert_eq!(args,["-p","/usage","--output-format","json"]);
    for key in ["OPENAI_API_KEY","ANTHROPIC_API_KEY","GOOGLE_API_KEY","GEMINI_API_KEY"] { assert!(std::env::var_os(key).is_none()); }
    match mode.as_str() {
        "oversize" => { print!("{}","x".repeat(1_048_577)); return; },
        "failure" => { eprintln!("synthetic secret must never reach diagnostic"); std::process::exit(2); },
        _=>(),
    }
    println!(r#"{{"status":"SUCCESS","num_turns":0,"usage":{{"total_tokens":0}},"command":{{"name":"usage","data":{{"groups":[{{"name":"Gemini","buckets":[{{"id":"weekly","name":"Weekly","remaining_fraction":0.86,"reset_time":"2026-12-01T12:00:00Z"}},{{"id":"5h","name":"Five hours","remaining_fraction":0.0}}]}}]}}}}}}"#);
}
