//! Read-only smoke check. Prints no credentials, account identifiers, or raw RPC responses.
fn main() {
    let path = tracel_quota::process::executable("codex").expect("Codex executable not found");
    match tracel_quota::codex::read(
        &path,
        std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
    ) {
        Ok(reading) => println!(
            "Connected: {} quota windows; reset inventory: {:?}",
            reading.windows.len(),
            reading.reset_credits.map(|c| c.len())
        ),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
