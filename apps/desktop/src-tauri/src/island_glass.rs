//! A clipped host-backdrop visual, never a whole-HWND system backdrop.
use std::cell::RefCell;
use windows::{
    core::Interface,
    System::{DispatcherQueue, DispatcherQueueController},
    Win32::{
        Foundation::HWND,
        Graphics::Dwm::*,
        System::WinRT::{
            Composition::ICompositorDesktopInterop, CreateDispatcherQueueController,
            DispatcherQueueOptions, DQTAT_COM_NONE, DQTYPE_THREAD_CURRENT,
        },
    },
    UI::Composition::{
        CompositionBackdropBrush, Compositor, ContainerVisual, Desktop::DesktopWindowTarget,
    },
};
use windows_numerics::{Vector2, Vector3};

struct Glass {
    compositor: Compositor,
    _target: DesktopWindowTarget,
    root: ContainerVisual,
    brush: CompositionBackdropBrush,
    enabled: bool,
    hwnd: isize,
}
thread_local! {
    static QUEUE: RefCell<Option<DispatcherQueueController>> = const { RefCell::new(None) };
    static GLASS: RefCell<Option<Glass>> = const { RefCell::new(None) };
}
pub fn clear() {
    GLASS.with(|slot| *slot.borrow_mut() = None);
}
pub fn enable(hwnd: HWND, enabled: bool) -> windows::core::Result<()> {
    // NONE removes the Windows 11 full-window material that ignores SetWindowRgn.
    unsafe {
        let none = 1i32;
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, &none as *const _ as _, 4);
    }
    if !enabled {
        GLASS.with(|slot| {
            if let Some(g) = slot.borrow_mut().as_mut() {
                g.enabled = false;
                let _ = g.root.Children().and_then(|c| c.RemoveAll());
            }
        });
        return Ok(());
    }
    unsafe {
        let yes = 1i32;
        DwmSetWindowAttribute(hwnd, DWMWA_USE_HOSTBACKDROPBRUSH, &yes as *const _ as _, 4)?;
    }
    if DispatcherQueue::GetForCurrentThread().is_err() {
        QUEUE.with(|q| -> windows::core::Result<()> {
            *q.borrow_mut() = Some(unsafe {
                CreateDispatcherQueueController(DispatcherQueueOptions {
                    dwSize: std::mem::size_of::<DispatcherQueueOptions>() as u32,
                    threadType: DQTYPE_THREAD_CURRENT,
                    apartmentType: DQTAT_COM_NONE,
                })?
            });
            Ok(())
        })?;
    }
    GLASS.with(|slot| -> windows::core::Result<()> {
        let mut slot = slot.borrow_mut();
        if let Some(g) = slot.as_mut() {
            if g.hwnd == hwnd.0 as isize {
                g.enabled = true;
                return Ok(());
            }
        }
        let compositor = Compositor::new()?;
        let interop: ICompositorDesktopInterop = compositor.cast()?;
        let target = unsafe { interop.CreateDesktopWindowTarget(hwnd, false)? };
        let root = compositor.CreateContainerVisual()?;
        target.SetRoot(&root)?;
        let brush = compositor.CreateHostBackdropBrush()?;
        *slot = Some(Glass {
            compositor,
            _target: target,
            root,
            brush,
            enabled: true,
            hwnd: hwnd.0 as isize,
        });
        Ok(())
    })
}

// Coalesced integer scanline spans reproduce both capsule corners and concave
// notch shoulders. No backdrop visual exists in the transparent exterior.
fn spans(w: i32, h: i32, r: f64, outline: Option<&[[f64; 2]]>) -> Vec<(i32, i32, i32, i32)> {
    let mut result: Vec<(i32, i32, i32, i32)> = Vec::new();
    for y in 0..h {
        let scan = y as f64 + 0.5;
        let (left, right) = if let Some(points) = outline {
            let mut xs = Vec::new();
            for i in 0..points.len() {
                let [x1, y1] = points[i];
                let [x2, y2] = points[(i + 1) % points.len()];
                if (y1 > scan) != (y2 > scan) {
                    xs.push(x1 + (scan - y1) * (x2 - x1) / (y2 - y1));
                }
            }
            xs.sort_by(f64::total_cmp);
            if xs.len() < 2 {
                continue;
            }
            (xs[0], xs[xs.len() - 1])
        } else {
            let dy = if scan < r {
                r - scan
            } else if scan > h as f64 - r {
                scan - (h as f64 - r)
            } else {
                0.0
            };
            let inset = r - (r * r - dy * dy).max(0.0).sqrt();
            (inset, w as f64 - inset)
        };
        let l = left.ceil().max(0.0) as i32;
        let right = right.floor().min(w as f64) as i32;
        if right <= l {
            continue;
        }
        if let Some(last) = result.last_mut() {
            if last.0 == l && last.2 == right - l && last.1 + last.3 == y {
                last.3 += 1;
                continue;
            }
        }
        result.push((l, y, right - l, 1));
    }
    result
}
pub fn update(
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    r: f64,
    outline: Option<&[[f64; 2]]>,
    scale: f64,
) -> windows::core::Result<()> {
    GLASS.with(|slot| -> windows::core::Result<()> {
        let slot = slot.borrow();
        let Some(g) = slot.as_ref().filter(|g| g.enabled) else {
            return Ok(());
        };
        let points = outline.map(|p| {
            p.iter()
                .map(|[x, y]| [x * scale, y * scale])
                .collect::<Vec<_>>()
        });
        let children = g.root.Children()?;
        children.RemoveAll()?;
        for (l, t, width, height) in spans(
            (w * scale).round() as i32,
            (h * scale).round() as i32,
            r * scale,
            points.as_deref(),
        ) {
            let visual = g.compositor.CreateSpriteVisual()?;
            visual.SetBrush(&g.brush)?;
            visual.SetSize(Vector2 {
                X: width as f32,
                Y: height as f32,
            })?;
            visual.SetOffset(Vector3 {
                X: (x * scale) as f32 + l as f32,
                Y: (y * scale) as f32 + t as f32,
                Z: 0.0,
            })?;
            children.InsertAtTop(&visual)?;
        }
        Ok(())
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mask_never_covers_capsule_corners_or_exterior() {
        let s = spans(104, 48, 24., None);
        assert!(s.len() < 48);
        assert!(s
            .iter()
            .all(|(x, y, w, h)| *x >= 0 && *y >= 0 && x + w <= 104 && y + h <= 48));
        assert!(s[0].0 > 0);
        assert!(s.iter().any(|(x, _, w, _)| *x <= 1 && *w >= 102));
    }
}

#[cfg(test)]
mod native_probe {
    #[test]
    fn hidden_composition_target_accepts_clipped_host_backdrop() {
        use windows_sys::Win32::UI::WindowsAndMessaging::*;
        unsafe {
            let _ = windows::Win32::System::Com::CoInitializeEx(
                None,
                windows::Win32::System::Com::COINIT_APARTMENTTHREADED,
            );
            let hwnd = CreateWindowExW(
                WS_EX_NOREDIRECTIONBITMAP | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                windows_sys::core::w!("STATIC"),
                windows_sys::core::w!(""),
                WS_POPUP,
                0,
                0,
                160,
                100,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            assert!(!hwnd.is_null());
            let result = (|| -> windows::core::Result<()> {
                super::enable(windows::Win32::Foundation::HWND(hwnd), true)?;
                super::update(16., 12., 104., 48., 24., None, 1.)?;
                super::enable(windows::Win32::Foundation::HWND(hwnd), false)?;
                Ok(())
            })();
            super::clear();
            DestroyWindow(hwnd);
            result.expect(
                "hidden native backdrop visual must initialize without a whole-window material",
            );
        }
    }
}
