//! One antialiased vector-clipped host-backdrop visual, never a whole-HWND material.
use std::cell::RefCell;
use windows::{
    core::{implement, Interface, Ref},
    Graphics::{IGeometrySource2D, IGeometrySource2D_Impl},
    System::{DispatcherQueue, DispatcherQueueController},
    Win32::{
        Foundation::HWND,
        Graphics::{
            Direct2D::{Common::*, *},
            Dwm::*,
        },
        System::WinRT::{
            Composition::ICompositorDesktopInterop,
            CreateDispatcherQueueController, DispatcherQueueOptions,
            Graphics::Direct2D::{IGeometrySource2DInterop, IGeometrySource2DInterop_Impl},
            DQTAT_COM_NONE, DQTYPE_THREAD_CURRENT,
        },
    },
    UI::Composition::{
        CompositionBorderMode, CompositionPath, Compositor, ContainerVisual,
        Desktop::DesktopWindowTarget, SpriteVisual,
    },
};
use windows_numerics::{Vector2, Vector3};

struct Glass {
    compositor: Compositor,
    _target: DesktopWindowTarget,
    _root: ContainerVisual,
    visual: SpriteVisual,
    factory: ID2D1Factory,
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
                let _ = g.visual.SetIsVisible(false);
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
                g.visual.SetIsVisible(true)?;
                return Ok(());
            }
        }
        let compositor = Compositor::new()?;
        let interop: ICompositorDesktopInterop = compositor.cast()?;
        let target = unsafe { interop.CreateDesktopWindowTarget(hwnd, false)? };
        let root = compositor.CreateContainerVisual()?;
        root.SetBorderMode(CompositionBorderMode::Soft)?;
        let visual = compositor.CreateSpriteVisual()?;
        visual.SetBorderMode(CompositionBorderMode::Soft)?;
        visual.SetBrush(&compositor.CreateHostBackdropBrush()?)?;
        root.Children()?.InsertAtTop(&visual)?;
        target.SetRoot(&root)?;
        let factory = unsafe { D2D1CreateFactory(D2D1_FACTORY_TYPE_MULTI_THREADED, None)? };
        *slot = Some(Glass {
            compositor,
            _target: target,
            _root: root,
            visual,
            factory,
            enabled: true,
            hwnd: hwnd.0 as isize,
        });
        Ok(())
    })
}

// The native geometry source lets Composition rasterize the same floating-point
// notch outline as the WebView instead of rebuilding its edge from opaque rows.
#[implement(IGeometrySource2D, IGeometrySource2DInterop)]
struct GeometrySource(ID2D1Geometry);
impl IGeometrySource2D_Impl for GeometrySource_Impl {}
impl IGeometrySource2DInterop_Impl for GeometrySource_Impl {
    fn GetGeometry(&self) -> windows::core::Result<ID2D1Geometry> {
        Ok(self.0.clone())
    }
    fn TryGetGeometryUsingFactory(
        &self,
        factory: Ref<ID2D1Factory>,
    ) -> windows::core::Result<ID2D1Geometry> {
        let own = unsafe { self.0.GetFactory()? };
        if factory.as_ref().is_some_and(|f| f == &own) {
            Ok(self.0.clone())
        } else {
            Err(windows::core::Error::from_hresult(
                windows::Win32::Foundation::E_NOTIMPL,
            ))
        }
    }
}
fn path_source(
    factory: &ID2D1Factory,
    points: &[[f64; 2]],
    scale: f64,
) -> windows::core::Result<IGeometrySource2D> {
    unsafe {
        let path = factory.CreatePathGeometry()?;
        let sink = path.Open()?;
        sink.SetFillMode(D2D1_FILL_MODE_WINDING);
        let vertices = physical_outline(points, scale);
        sink.BeginFigure(vertices[0], D2D1_FIGURE_BEGIN_FILLED);
        sink.AddLines(&vertices[1..]);
        sink.EndFigure(D2D1_FIGURE_END_CLOSED);
        sink.Close()?;
        Ok(GeometrySource(path.cast()?).into())
    }
}
fn physical_outline(points: &[[f64; 2]], scale: f64) -> Vec<Vector2> {
    points
        .iter()
        .map(|[x, y]| Vector2 {
            X: (x * scale) as f32,
            Y: (y * scale) as f32,
        })
        .collect()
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
        // Keep subpixel geometry at fractional DPI. Integer inward rounding was
        // leaving an opaque dark row of pixels between the glass and CSS curve.
        let size = Vector2 {
            X: (w * scale) as f32,
            Y: (h * scale) as f32,
        };
        let clip = if let Some(points) = outline {
            let source = path_source(&g.factory, points, scale)?;
            let path = CompositionPath::Create(&source)?;
            let geometry = g.compositor.CreatePathGeometryWithPath(&path)?;
            g.compositor.CreateGeometricClipWithGeometry(&geometry)?
        } else {
            let geometry = g.compositor.CreateRoundedRectangleGeometry()?;
            geometry.SetSize(size)?;
            let radius = (r * scale) as f32;
            geometry.SetCornerRadius(Vector2 {
                X: radius,
                Y: radius,
            })?;
            g.compositor.CreateGeometricClipWithGeometry(&geometry)?
        };
        g.visual.SetSize(size)?;
        g.visual.SetOffset(Vector3 {
            X: (x * scale) as f32,
            Y: (y * scale) as f32,
            Z: 0.0,
        })?;
        g.visual.SetClip(&clip)?;
        Ok(())
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fractional_dpi_outline_keeps_subpixel_coverage() {
        let points = [[0.25, 0.5], [104.25, 0.5], [104.25, 48.5]];
        let physical = physical_outline(&points, 1.5);
        assert_eq!(physical[0], Vector2 { X: 0.375, Y: 0.75 });
        assert_eq!(physical[1].X, 156.375);
        assert_eq!(physical[2].Y, 72.75);
    }
}

#[cfg(test)]
mod native_probe {
    #[test]
    #[ignore = "Interactive compositor edge inspection; opens an isolated 90-second native probe"]
    fn visible_glass_edge_probe() {
        use windows_sys::Win32::{
            Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
            Graphics::Gdi::*,
            UI::WindowsAndMessaging::*,
        };
        unsafe extern "system" fn paint(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
            if msg == WM_PAINT {
                let mut ps: PAINTSTRUCT = unsafe { std::mem::zeroed() };
                let dc = unsafe { BeginPaint(hwnd, &mut ps) };
                let mut bounds: RECT = unsafe { std::mem::zeroed() };
                unsafe {
                    GetClientRect(hwnd, &mut bounds);
                }
                for y in (0..bounds.bottom).step_by(12) {
                    for x in (0..bounds.right).step_by(12) {
                        let color = match ((x / 12) + (y / 12)) % 3 {
                            0 => 0x00e8eeee,
                            1 => 0x009a7570,
                            _ => 0x00392f2a,
                        };
                        let brush = unsafe { CreateSolidBrush(color) };
                        let tile = RECT {
                            left: x,
                            top: y,
                            right: x + 12,
                            bottom: y + 12,
                        };
                        unsafe {
                            FillRect(dc, &tile, brush);
                            DeleteObject(brush);
                        }
                    }
                }
                unsafe {
                    EndPaint(hwnd, &ps);
                }
                return 0;
            }
            unsafe { DefWindowProcW(hwnd, msg, wp, lp) }
        }
        unsafe extern "system" fn transparent(
            hwnd: HWND,
            msg: u32,
            wp: WPARAM,
            lp: LPARAM,
        ) -> LRESULT {
            if msg == WM_ERASEBKGND {
                return 1;
            }
            if msg == WM_PAINT {
                let mut ps: PAINTSTRUCT = unsafe { std::mem::zeroed() };
                unsafe {
                    BeginPaint(hwnd, &mut ps);
                    EndPaint(hwnd, &ps);
                }
                return 0;
            }
            unsafe { DefWindowProcW(hwnd, msg, wp, lp) }
        }
        unsafe {
            let _ = windows::Win32::System::Com::CoInitializeEx(
                None,
                windows::Win32::System::Com::COINIT_APARTMENTTHREADED,
            );
            let class = windows_sys::core::w!("TracelGlassProbeCanvas");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(paint),
                lpszClassName: class,
                ..std::mem::zeroed()
            };
            RegisterClassW(&wc);
            let glass_class = windows_sys::core::w!("TracelGlassProbePlane");
            let glass_wc = WNDCLASSW {
                lpfnWndProc: Some(transparent),
                lpszClassName: glass_class,
                ..std::mem::zeroed()
            };
            RegisterClassW(&glass_wc);
            let background = CreateWindowExW(
                WS_EX_NOACTIVATE | WS_EX_TOPMOST,
                class,
                windows_sys::core::w!("Tracel glass edge probe"),
                WS_OVERLAPPEDWINDOW,
                120,
                120,
                680,
                390,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            assert!(!background.is_null());
            let mut origin = windows_sys::Win32::Foundation::POINT { x: 0, y: 0 };
            ClientToScreen(background, &mut origin);
            let hwnd = CreateWindowExW(
                WS_EX_NOREDIRECTIONBITMAP | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                glass_class,
                windows_sys::core::w!("Tracel glass plane"),
                WS_POPUP,
                origin.x,
                origin.y,
                660,
                350,
                background,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            assert!(!hwnd.is_null());
            super::enable(windows::Win32::Foundation::HWND(hwnd), true).unwrap();
            let region = CreateRectRgn(0, 0, 0, 0);
            // Logical capsule sizes at 100%, 125%, 150% and 200%. The fourth
            // is expanded-sized so both compact and large radii are visible.
            for (x, y, w, h, r, scale) in [
                (24., 24., 104., 48., 24., 1.),
                (180., 24., 104., 48., 24., 1.25),
                (360., 24., 104., 48., 24., 1.5),
                (24., 92., 280., 100., 25., 2.),
            ] {
                super::update(x / scale, y / scale, w, h, r, None, scale).unwrap();
                super::GLASS.with(|slot| {
                    let slot = slot.borrow();
                    let g = slot.as_ref().unwrap();
                    let copy = g.compositor.CreateSpriteVisual().unwrap();
                    copy.SetBrush(&g.visual.Brush().unwrap()).unwrap();
                    copy.SetClip(&g.visual.Clip().unwrap()).unwrap();
                    copy.SetSize(g.visual.Size().unwrap()).unwrap();
                    copy.SetOffset(g.visual.Offset().unwrap()).unwrap();
                    copy.SetBorderMode(windows::UI::Composition::CompositionBorderMode::Soft)
                        .unwrap();
                    g._root.Children().unwrap().InsertAtTop(&copy).unwrap();
                });
                let capsule = CreateRoundRectRgn(
                    x as i32,
                    y as i32,
                    (x + w * scale).ceil() as i32,
                    (y + h * scale).ceil() as i32,
                    (2. * r * scale).round() as i32,
                    (2. * r * scale).round() as i32,
                );
                CombineRgn(region, region, capsule, RGN_OR);
                DeleteObject(capsule);
            }
            super::GLASS.with(|slot| {
                slot.borrow()
                    .as_ref()
                    .unwrap()
                    .visual
                    .SetIsVisible(false)
                    .unwrap()
            });
            let guarded = crate::island::antialias_guard_region(region, 2).unwrap();
            DeleteObject(region);
            SetWindowRgn(hwnd, guarded, 1);
            ShowWindow(background, SW_SHOWNOACTIVATE);
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let start = std::time::Instant::now();
            let mut msg: MSG = std::mem::zeroed();
            while start.elapsed() < std::time::Duration::from_secs(90) && IsWindow(background) != 0
            {
                while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                std::thread::sleep(std::time::Duration::from_millis(8));
            }
            super::clear();
            DestroyWindow(hwnd);
            DestroyWindow(background);
            UnregisterClassW(class, std::ptr::null_mut());
            UnregisterClassW(glass_class, std::ptr::null_mut());
        }
    }
    #[test]
    fn hidden_composition_target_accepts_antialiased_round_and_notch_clips() {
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
                360,
                200,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            assert!(!hwnd.is_null());
            let result = (|| -> windows::core::Result<()> {
                super::enable(windows::Win32::Foundation::HWND(hwnd), true)?;
                super::update(16.25, 12.5, 104., 48., 24., None, 1.5)?;
                let notch = [
                    [0., 0.],
                    [160., 0.],
                    [150.5, 10.25],
                    [145., 60.],
                    [15., 60.],
                    [9.5, 10.25],
                ];
                super::update(16.25, 12.5, 160., 60., 24., Some(&notch), 1.25)?;
                super::enable(windows::Win32::Foundation::HWND(hwnd), false)?;
                super::enable(windows::Win32::Foundation::HWND(hwnd), true)?;
                Ok(())
            })();
            super::clear();
            DestroyWindow(hwnd);
            result.expect("vector-clipped native backdrop must initialize at fractional DPI without a whole-window material");
        }
    }
}
