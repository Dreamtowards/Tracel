//! Read-only Windows privacy usage metadata; never opens the microphone.
use serde::Serialize;
#[derive(Default, Serialize)]
pub struct Usage {
    apps: Vec<String>,
    available: bool,
}
pub fn read() -> Usage {
    #[cfg(windows)]
    {
        platform::read()
    }
    #[cfg(not(windows))]
    {
        Usage::default()
    }
}
#[cfg(windows)]
mod platform {
    use super::Usage;
    use std::ptr;
    use windows_sys::Win32::{
        Foundation::{ERROR_NO_MORE_ITEMS, ERROR_SUCCESS},
        System::Registry::*,
    };
    struct Key(HKEY);
    impl Drop for Key {
        fn drop(&mut self) {
            unsafe {
                RegCloseKey(self.0);
            }
        }
    }
    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }
    fn open(parent: HKEY, path: &str) -> Option<Key> {
        let mut key = ptr::null_mut();
        (unsafe { RegOpenKeyExW(parent, wide(path).as_ptr(), 0, KEY_READ, &mut key) }
            == ERROR_SUCCESS)
            .then_some(Key(key))
    }
    fn children(key: &Key) -> Option<Vec<String>> {
        let mut result = Vec::new();
        for index in 0..512 {
            let mut name = [0u16; 1024];
            let mut size = name.len() as u32;
            let code = unsafe {
                RegEnumKeyExW(
                    key.0,
                    index,
                    name.as_mut_ptr(),
                    &mut size,
                    ptr::null(),
                    ptr::null_mut(),
                    ptr::null_mut(),
                    ptr::null_mut(),
                )
            };
            if code == ERROR_NO_MORE_ITEMS {
                return Some(result);
            }
            if code != ERROR_SUCCESS {
                return None;
            }
            result.push(String::from_utf16_lossy(&name[..size as usize]));
        }
        None
    }
    fn timestamp(key: &Key, name: &str) -> Option<u64> {
        let mut kind = 0;
        let mut size = 8;
        let mut value = 0u64;
        let code = unsafe {
            RegQueryValueExW(
                key.0,
                wide(name).as_ptr(),
                ptr::null(),
                &mut kind,
                &mut value as *mut _ as *mut u8,
                &mut size,
            )
        };
        (code == ERROR_SUCCESS && kind == REG_QWORD && size == 8).then_some(value)
    }
    pub fn read() -> Usage {
        let Some(root) = open(
            HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone",
        ) else {
            return Usage::default();
        };
        let mut apps = Vec::new();
        let Some(names) = children(&root) else {
            return Usage::default();
        };
        let mut available = true;
        for name in names {
            if name == "NonPackaged" {
                if let Some(group) = open(root.0, &name) {
                    if let Some(entries) = children(&group) {
                        for entry in entries {
                            inspect(&group, &entry, &mut apps);
                        }
                    } else {
                        available = false;
                    }
                } else {
                    available = false;
                }
            } else {
                inspect(&root, &name, &mut apps);
            }
        }
        apps.sort();
        apps.dedup();
        apps.truncate(16);
        Usage { apps, available }
    }
    fn inspect(parent: &Key, name: &str, apps: &mut Vec<String>) {
        let Some(key) = open(parent.0, name) else {
            return;
        };
        if timestamp(&key, "LastUsedTimeStart").is_some_and(|t| t > 0)
            && timestamp(&key, "LastUsedTimeStop") == Some(0)
        {
            apps.push(name.rsplit(['#', '\\']).next().unwrap_or(name).to_string());
        }
    }
}
