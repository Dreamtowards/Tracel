/// Apply the same rounded surface to the native input region. Ownership of a
/// successful region passes to Windows; failed regions must be deleted here.
#[cfg(windows)]
pub fn shape(window: &gpui::Window, expanded: bool) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows_sys::Win32::{
        Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn},
        UI::WindowsAndMessaging::*,
    };
    let Ok(handle) = HasWindowHandle::window_handle(window) else {
        return;
    };
    let RawWindowHandle::Win32(handle) = handle.as_raw() else {
        return;
    };
    let hwnd = handle.hwnd.get() as *mut std::ffi::c_void;
    let mut rect = windows_sys::Win32::Foundation::RECT::default();
    unsafe {
        if GetClientRect(hwnd, &mut rect) == 0 {
            return;
        }
        let scale = window.scale_factor();
        let inset = (8.0 * scale).round() as i32;
        let diameter = ((if expanded { 48.0 } else { 64.0 }) * scale).round() as i32;
        let region = CreateRoundRectRgn(
            inset,
            inset,
            rect.right - inset + 1,
            rect.bottom - inset + 1,
            diameter,
            diameter,
        );
        if !region.is_null() && SetWindowRgn(hwnd, region, 1) == 0 {
            DeleteObject(region);
        }
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

#[cfg(not(windows))]
pub fn shape(_: &gpui::Window, _: bool) {}
