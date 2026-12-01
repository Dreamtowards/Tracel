/// Apply the same rounded surface to the native input region. Ownership of a
/// successful region passes to Windows; failed regions must be deleted here.
#[cfg(windows)]
pub fn shape(window: &gpui::Window, radius: f32, cx: &gpui::App) {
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
    let raw = handle.hwnd.get();
    let scale = window.scale_factor();
    // Win32 positioning sends synchronous messages. Run after GPUI releases its
    // current window update, matching the framework's own resize implementation.
    cx.foreground_executor()
        .spawn(async move {
            let hwnd = raw as *mut std::ffi::c_void;
            let mut rect = windows_sys::Win32::Foundation::RECT::default();
            unsafe {
                if GetClientRect(hwnd, &mut rect) == 0 {
                    return;
                }
                let inset = (8.0 * scale).round() as i32;
                let diameter = (2.0 * radius * scale).round() as i32;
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
        })
        .detach();
}

#[cfg(not(windows))]
pub fn shape(_: &gpui::Window, _: f32, _: &gpui::App) {}
