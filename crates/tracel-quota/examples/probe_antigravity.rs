//! Opt-in diagnostic; pass the absolute path to a native agy executable.
//! Prints only normalized counts/errors, never raw CLI output or credentials.
use std::sync::{atomic::AtomicBool, Arc};
fn main() {
    let path = std::env::args_os()
        .nth(1)
        .map(std::path::PathBuf::from)
        .or_else(|| tracel_quota::process::executable("agy"))
        .expect("agy executable not found");
    match tracel_quota::antigravity::read(&path, Arc::new(AtomicBool::new(false))) {
        Ok(reading) => println!(
            "Antigravity usage: {} measured windows; {} reset timestamps",
            reading.windows.len(),
            reading
                .windows
                .iter()
                .filter(|w| w.resets_at.is_some())
                .count()
        ),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
