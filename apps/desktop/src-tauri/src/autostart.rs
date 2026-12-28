//! Per-user Windows logon startup. This never changes collection preferences.
use serde::Serialize;

const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const VALUE_NAME: &str = "Tracel Activity";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    pub needs_repair: bool,
    pub executable_path: String,
    pub registered_path: Option<String>,
}

fn can_register(enabled: bool, is_debug: bool) -> Result<(), String> {
    if enabled && is_debug {
        return Err(
            "Debug builds cannot be registered for Windows startup. Use the packaged Tracel.exe release instead."
                .into(),
        );
    }
    Ok(())
}

fn executable_path() -> Result<String, String> {
    let path = std::env::current_exe().map_err(|error| error.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

fn command(path: &str) -> String {
    format!("\"{path}\"")
}

fn registered_path(value: &str) -> Option<&str> {
    let path = value.strip_prefix('"')?.strip_suffix('"')?;
    let name = std::path::Path::new(path).file_name()?.to_str()?;
    (name.eq_ignore_ascii_case("Tracel.exe") || name.eq_ignore_ascii_case("tracel-desktop.exe"))
        .then_some(path)
}

fn display_path(value: &str) -> Option<&str> {
    let value = value.trim();
    if let Some(quoted) = value.strip_prefix('"') {
        return quoted
            .split_once('"')
            .map(|(path, _)| path)
            .filter(|path| !path.is_empty());
    }
    let lower = value.to_ascii_lowercase();
    lower.match_indices(".exe").find_map(|(index, suffix)| {
        let end = index + suffix.len();
        (value[end..].is_empty() || value[end..].starts_with(char::is_whitespace))
            .then_some(&value[..end])
    })
}

#[cfg(windows)]
mod registry {
    use super::{
        can_register, command, display_path, executable_path, registered_path, Status, RUN_KEY,
        VALUE_NAME,
    };
    use std::{ptr, sync::Mutex};
    use windows_sys::Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS},
        System::Registry::{
            RegCloseKey, RegCreateKeyW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW,
            RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_EXPAND_SZ,
            REG_SZ,
        },
    };

    static MUTATION: Mutex<()> = Mutex::new(());

    struct Key(HKEY);
    impl Drop for Key {
        fn drop(&mut self) {
            unsafe {
                RegCloseKey(self.0);
            }
        }
    }
    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(Some(0)).collect()
    }
    fn failure(action: &str, code: u32) -> String {
        format!("Could not {action} Windows startup entry (Windows error {code}).")
    }
    fn open(path: &str, create: bool, writable: bool) -> Result<Option<Key>, String> {
        let mut key = ptr::null_mut();
        let path = wide(path);
        let code = if create {
            unsafe { RegCreateKeyW(HKEY_CURRENT_USER, path.as_ptr(), &mut key) }
        } else {
            unsafe {
                RegOpenKeyExW(
                    HKEY_CURRENT_USER,
                    path.as_ptr(),
                    0,
                    KEY_QUERY_VALUE | if writable { KEY_SET_VALUE } else { 0 },
                    &mut key,
                )
            }
        };
        if !create && code == ERROR_FILE_NOT_FOUND {
            return Ok(None);
        }
        if code != ERROR_SUCCESS {
            return Err(failure("open", code));
        }
        Ok(Some(Key(key)))
    }
    enum Entry {
        Text { value: String, literal: bool },
        Other,
    }

    fn read(key: &Key, value_name: &str) -> Result<Option<Entry>, String> {
        let name = wide(value_name);
        let mut kind = 0;
        let mut bytes = 0;
        let code = unsafe {
            RegQueryValueExW(
                key.0,
                name.as_ptr(),
                ptr::null(),
                &mut kind,
                ptr::null_mut(),
                &mut bytes,
            )
        };
        if code == ERROR_FILE_NOT_FOUND {
            return Ok(None);
        }
        if code != ERROR_SUCCESS {
            return Err(failure("read", code));
        }
        if !matches!(kind, REG_SZ | REG_EXPAND_SZ) || bytes > 32_768 || bytes % 2 != 0 || bytes < 2
        {
            return Ok(Some(Entry::Other));
        }
        let mut data = vec![0u16; bytes as usize / 2];
        let code = unsafe {
            RegQueryValueExW(
                key.0,
                name.as_ptr(),
                ptr::null(),
                &mut kind,
                data.as_mut_ptr().cast(),
                &mut bytes,
            )
        };
        if code != ERROR_SUCCESS {
            return Err(failure("read", code));
        }
        if !matches!(kind, REG_SZ | REG_EXPAND_SZ)
            || bytes as usize > data.len() * 2
            || bytes % 2 != 0
        {
            return Err(
                "The Tracel startup entry changed while it was being read. Try again.".into(),
            );
        }
        data.truncate(bytes as usize / 2);
        if data.last() == Some(&0) {
            data.pop();
        }
        Ok(Some(match String::from_utf16(&data) {
            Ok(value) => Entry::Text {
                value,
                literal: kind == REG_SZ,
            },
            Err(_) => Entry::Other,
        }))
    }
    fn status_for(key: Option<&Key>, value_name: &str, current: String) -> Result<Status, String> {
        let value = key.map(|key| read(key, value_name)).transpose()?.flatten();
        let (enabled, matches_current, registered) = match value.as_ref() {
            Some(Entry::Text { value, literal }) => {
                let matches_current = *literal && value.eq_ignore_ascii_case(&command(&current));
                let owned = matches_current || (*literal && registered_path(value).is_some());
                (owned, matches_current, display_path(value))
            }
            _ => (false, false, None),
        };
        Ok(Status {
            enabled,
            needs_repair: value.is_some() && !matches_current,
            executable_path: current,
            registered_path: registered.map(str::to_owned),
        })
    }
    fn status_at(path: &str, value_name: &str, current: String) -> Result<Status, String> {
        let key = open(path, false, false)?;
        status_for(key.as_ref(), value_name, current)
    }
    fn set_at(
        path: &str,
        value_name: &str,
        current: String,
        enabled: bool,
        replace_existing: bool,
    ) -> Result<Status, String> {
        let _guard = MUTATION.lock().map_err(|error| error.to_string())?;
        let key = open(path, enabled, true)?;
        let previous = status_for(key.as_ref(), value_name, current.clone())?;
        if previous.needs_repair && !previous.enabled && !(enabled && replace_existing) {
            return Err("Windows already has a startup entry for Tracel. Use Replace startup entry to update it.".into());
        }
        if let Some(key) = key.as_ref() {
            let name = wide(value_name);
            let code = if enabled {
                let value = wide(&command(&current));
                unsafe {
                    RegSetValueExW(
                        key.0,
                        name.as_ptr(),
                        0,
                        REG_SZ,
                        value.as_ptr().cast(),
                        (value.len() * 2) as u32,
                    )
                }
            } else {
                unsafe { RegDeleteValueW(key.0, name.as_ptr()) }
            };
            if code != ERROR_SUCCESS && !(code == ERROR_FILE_NOT_FOUND && !enabled) {
                return Err(failure("update", code));
            }
        }
        status_for(key.as_ref(), value_name, current)
    }
    pub fn status() -> Result<Status, String> {
        status_at(RUN_KEY, VALUE_NAME, executable_path()?)
    }
    pub fn set(enabled: bool, replace_existing: bool) -> Result<Status, String> {
        can_register(enabled, cfg!(debug_assertions))?;
        set_at(
            RUN_KEY,
            VALUE_NAME,
            executable_path()?,
            enabled,
            replace_existing,
        )
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use windows_sys::Win32::System::Registry::RegDeleteKeyW;

        #[test]
        fn isolated_registry_entry_roundtrips_and_repairs_a_moved_exe() {
            let path = format!(
                r"Software\TracelAutostartTest{}_{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            );
            let first = r"C:\Tracel old\Tracel.exe".to_string();
            let second = r"C:\Tracel new\Tracel.exe".to_string();
            assert!(!status_at(&path, VALUE_NAME, first.clone()).unwrap().enabled);
            assert!(
                set_at(&path, VALUE_NAME, first.clone(), true, false)
                    .unwrap()
                    .enabled
            );
            let moved = status_at(&path, VALUE_NAME, second.clone()).unwrap();
            assert!(moved.enabled && moved.needs_repair);
            let repaired = set_at(&path, VALUE_NAME, second, true, true).unwrap();
            assert!(repaired.enabled && !repaired.needs_repair);
            assert!(
                !set_at(&path, VALUE_NAME, first.clone(), false, false)
                    .unwrap()
                    .enabled
            );
            let key = open(&path, false, true).unwrap().unwrap();
            let legacy = wide(r#"C:\Old install\Tracel.exe --startup"#);
            assert_eq!(
                unsafe {
                    RegSetValueExW(
                        key.0,
                        wide(VALUE_NAME).as_ptr(),
                        0,
                        REG_EXPAND_SZ,
                        legacy.as_ptr().cast(),
                        (legacy.len() * 2) as u32,
                    )
                },
                ERROR_SUCCESS
            );
            let conflict = status_at(&path, VALUE_NAME, first.clone()).unwrap();
            assert!(!conflict.enabled && conflict.needs_repair);
            assert_eq!(
                conflict.registered_path.as_deref(),
                Some(r"C:\Old install\Tracel.exe")
            );
            assert!(set_at(&path, VALUE_NAME, first.clone(), true, false).is_err());
            assert!(set_at(&path, VALUE_NAME, first.clone(), false, false).is_err());
            let replaced = set_at(&path, VALUE_NAME, first, true, true).unwrap();
            assert!(replaced.enabled && !replaced.needs_repair);
            drop(key);
            assert_eq!(
                unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, wide(&path).as_ptr()) },
                ERROR_SUCCESS
            );
        }
    }
}

#[cfg(windows)]
pub use registry::{set, status};

#[cfg(not(windows))]
pub fn status() -> Result<Status, String> {
    Err("Requires Windows".into())
}
#[cfg(not(windows))]
pub fn set(_: bool, _: bool) -> Result<Status, String> {
    Err("Requires Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn startup_command_is_quoted_and_only_our_exe_names_are_recognized() {
        assert_eq!(
            command(r"C:\Program Files\Tracel\Tracel.exe"),
            r#""C:\Program Files\Tracel\Tracel.exe""#
        );
        assert_eq!(
            registered_path(r#""C:\Tracel\Tracel.exe""#),
            Some(r"C:\Tracel\Tracel.exe")
        );
        assert!(registered_path(r#""C:\Other\other.exe""#).is_none());
        assert!(registered_path(r#""C:\Tracel\Tracel.exe" --other"#).is_none());
        assert_eq!(
            display_path(r#""C:\Old app\Other.EXE" --argument"#),
            Some(r"C:\Old app\Other.EXE")
        );
        assert_eq!(
            display_path(r"C:\Old app\Other.EXE --argument"),
            Some(r"C:\Old app\Other.EXE")
        );
    }

    #[test]
    fn debug_builds_cannot_register_autostart_but_can_disable() {
        assert!(can_register(true, true).is_err());
        assert!(can_register(false, true).is_ok());
        assert!(can_register(true, false).is_ok());
        assert!(can_register(false, false).is_ok());
    }
}
