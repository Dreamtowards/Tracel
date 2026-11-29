//! Explicit read-only smoke test; prints no credentials or account identifiers.
fn main() {
    match tracel_quota::cursor::read() {
        Ok(reading) => println!(
            "Connected: {} measured quota windows",
            reading.windows.len()
        ),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
