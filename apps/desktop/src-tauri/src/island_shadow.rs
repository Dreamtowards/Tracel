//! Click-through, non-activating alpha shadow; never enables DWM's white window frame.
use windows_sys::Win32::{
    Foundation::{HWND, POINT, SIZE},
    Graphics::Gdi::*,
    UI::WindowsAndMessaging::*,
};

#[derive(Default)]
pub struct Shadow {
    hwnd: isize,
    offset: (i32, i32),
    geometry: Vec<[i32; 2]>,
    size: (i32, i32),
}

impl Shadow {
    pub fn hide(&self) {
        if self.hwnd != 0 {
            unsafe {
                ShowWindowAsync(self.hwnd as HWND, SW_HIDE);
            }
        }
    }
    pub fn clear(&mut self) {
        if self.hwnd != 0 && unsafe { IsWindow(self.hwnd as HWND) } != 0 {
            unsafe {
                DestroyWindow(self.hwnd as HWND);
            }
        }
        *self = Self::default();
    }

    pub fn follow(&self, x: i32, y: i32) {
        if self.hwnd != 0 {
            unsafe {
                SetWindowPos(
                    self.hwnd as HWND,
                    std::ptr::null_mut(),
                    x + self.offset.0,
                    y + self.offset.1,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER,
                );
            }
        }
    }

    pub fn update(
        &mut self,
        owner: HWND,
        origin: (i32, i32),
        rect: (f64, f64, f64, f64, f64),
        outline: Option<&[[f64; 2]]>,
        scale: f64,
    ) -> Result<(), String> {
        let (x, y, width, height, radius) = rect;
        let margin = (18.0 * scale).ceil() as i32;
        let size = (
            (width * scale).ceil() as i32 + margin * 2,
            (height * scale).ceil() as i32 + margin * 2,
        );
        let rounded;
        let outline = match outline {
            Some(points) => points,
            None => {
                rounded = rounded_outline(width, height, radius);
                &rounded
            }
        };
        let points: Vec<[i32; 2]> = outline
            .iter()
            .map(|[x, y]| {
                [
                    (x * scale).round() as i32 + margin,
                    (y * scale).round() as i32 + margin,
                ]
            })
            .collect();
        self.offset = (
            (x * scale).round() as i32 - margin,
            (y * scale).round() as i32 - margin,
        );
        if self.hwnd == 0 {
            let hwnd = unsafe {
                CreateWindowExW(
                    WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                    windows_sys::core::w!("STATIC"),
                    windows_sys::core::w!(""),
                    WS_POPUP,
                    0,
                    0,
                    0,
                    0,
                    owner,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                )
            };
            if hwnd.is_null() {
                return Err(std::io::Error::last_os_error().to_string());
            }
            // An owned popup follows its owner in the topmost group. Its interior
            // is fully transparent, and WS_EX_TRANSPARENT passes all mouse input through.
            self.hwnd = hwnd as isize;
        }
        if self.geometry != points || self.size != size {
            let pixels = shadow_pixels(
                size.0 as usize,
                size.1 as usize,
                &points,
                (3.0 * scale).ceil() as usize,
                (4.0 * scale).round() as i32,
            );
            self.upload(origin, size, &pixels)?;
            self.geometry = points;
            self.size = size;
        } else {
            self.follow(origin.0, origin.1);
        }
        unsafe {
            ShowWindow(self.hwnd as HWND, SW_SHOWNOACTIVATE);
        }
        Ok(())
    }

    fn upload(&self, origin: (i32, i32), size: (i32, i32), pixels: &[u32]) -> Result<(), String> {
        unsafe {
            let screen = GetDC(std::ptr::null_mut());
            let dc = CreateCompatibleDC(screen);
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: size.0,
                    biHeight: -size.1,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB,
                    ..std::mem::zeroed()
                },
                ..std::mem::zeroed()
            };
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(
                screen,
                &info,
                DIB_RGB_COLORS,
                &mut bits,
                std::ptr::null_mut(),
                0,
            );
            if dc.is_null() || bitmap.is_null() || bits.is_null() {
                if !bitmap.is_null() {
                    DeleteObject(bitmap);
                }
                if !dc.is_null() {
                    DeleteDC(dc);
                }
                ReleaseDC(std::ptr::null_mut(), screen);
                return Err("Cannot allocate island shadow".into());
            }
            std::ptr::copy_nonoverlapping(pixels.as_ptr(), bits.cast::<u32>(), pixels.len());
            let old = SelectObject(dc, bitmap);
            let position = POINT {
                x: origin.0 + self.offset.0,
                y: origin.1 + self.offset.1,
            };
            let dimensions = SIZE {
                cx: size.0,
                cy: size.1,
            };
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            let result = UpdateLayeredWindow(
                self.hwnd as HWND,
                screen,
                &position,
                &dimensions,
                dc,
                &POINT { x: 0, y: 0 },
                0,
                &blend,
                ULW_ALPHA,
            );
            SelectObject(dc, old);
            DeleteObject(bitmap);
            DeleteDC(dc);
            ReleaseDC(std::ptr::null_mut(), screen);
            if result == 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
        }
        Ok(())
    }
}

fn rounded_outline(width: f64, height: f64, radius: f64) -> Vec<[f64; 2]> {
    let r = radius.min(width / 2.0).min(height / 2.0);
    [
        (width - r, r, -90.0),
        (width - r, height - r, 0.0),
        (r, height - r, 90.0),
        (r, r, 180.0),
    ]
    .into_iter()
    .flat_map(|(cx, cy, start)| {
        (0..=12).map(move |i| {
            let angle = (start + i as f64 * 90.0 / 12.0).to_radians();
            [cx + r * angle.cos(), cy + r * angle.sin()]
        })
    })
    .collect()
}

fn mask(width: usize, height: usize, points: &[[i32; 2]], dy: i32) -> Vec<f32> {
    let mut data = vec![0.0; width * height];
    let mut crossings = Vec::with_capacity(points.len());
    for y in 0..height {
        crossings.clear();
        let scan = y as f64 + 0.5 - dy as f64;
        for i in 0..points.len() {
            let [x1, y1] = points[i];
            let [x2, y2] = points[(i + 1) % points.len()];
            if (y1 as f64 > scan) != (y2 as f64 > scan) {
                crossings
                    .push(x1 as f64 + (scan - y1 as f64) * (x2 - x1) as f64 / (y2 - y1) as f64);
            }
        }
        crossings.sort_by(f64::total_cmp);
        for pair in crossings.chunks_exact(2) {
            let from = (pair[0] - 0.5).ceil().max(0.0).min(width as f64) as usize;
            let to = (pair[1] - 0.5).ceil().max(0.0).min(width as f64) as usize;
            data[y * width + from..y * width + to].fill(255.0);
        }
    }
    data
}

fn blur(
    source: &[f32],
    target: &mut [f32],
    width: usize,
    height: usize,
    radius: usize,
    vertical: bool,
) {
    let (lines, length, stride) = if vertical {
        (width, height, width)
    } else {
        (height, width, 1)
    };
    for line in 0..lines {
        let start = if vertical { line } else { line * width };
        let mut sum: f32 = (0..=radius.min(length - 1))
            .map(|i| source[start + i * stride])
            .sum();
        for i in 0..length {
            target[start + i * stride] = sum / (radius * 2 + 1) as f32;
            if i >= radius {
                sum -= source[start + (i - radius) * stride];
            }
            if i + radius + 1 < length {
                sum += source[start + (i + radius + 1) * stride];
            }
        }
    }
}

fn shadow_pixels(
    width: usize,
    height: usize,
    points: &[[i32; 2]],
    radius: usize,
    dy: i32,
) -> Vec<u32> {
    let interior = mask(width, height, points, 0);
    let mut a = mask(width, height, points, dy);
    let mut b = vec![0.0; a.len()];
    for _ in 0..3 {
        blur(&a, &mut b, width, height, radius, false);
        blur(&b, &mut a, width, height, radius, true);
    }
    a.iter()
        .zip(interior)
        .map(|(alpha, inside)| {
            if inside > 0.0 {
                0
            } else {
                ((*alpha * 0.28).clamp(0.0, 255.0) as u32) << 24
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shadow_has_no_opaque_interior_or_rgb_and_fades_outside() {
        let pixels = shadow_pixels(80, 70, &[[20, 20], [60, 20], [60, 50], [20, 50]], 3, 4);
        assert_eq!(pixels[35 * 80 + 40], 0);
        assert_eq!(pixels[0], 0);
        assert!(pixels[53 * 80 + 40] >> 24 > 0);
        assert!(pixels
            .iter()
            .all(|pixel| pixel & 0x00ffffff == 0 && pixel >> 24 <= 72));
        assert!(pixels[53 * 80 + 40] > pixels[62 * 80 + 40]);
    }
}
