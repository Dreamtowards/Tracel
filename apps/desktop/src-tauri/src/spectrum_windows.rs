use super::{analyze, Analysis};
use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};
use windows::{
    core::GUID,
    Win32::{Media::Audio::*, System::Com::*},
};
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe {
            CoUninitialize();
        }
    }
}
struct Mix(*mut WAVEFORMATEX);
impl Drop for Mix {
    fn drop(&mut self) {
        unsafe {
            CoTaskMemFree(Some(self.0.cast()));
        }
    }
}
pub struct Reader {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    devices: IMMDeviceEnumerator,
    device_id: String,
    rate: u32,
    channels: usize,
    bytes: usize,
    float: bool,
    buffers: Vec<VecDeque<f32>>,
    last: Instant,
    checked: Instant,
    _apartment: Apartment,
}
fn device_id(device: &IMMDevice) -> windows::core::Result<String> {
    unsafe {
        let id = device.GetId()?;
        let result = id.to_string();
        CoTaskMemFree(Some(id.0.cast()));
        Ok(result?)
    }
}
impl Reader {
    pub fn new() -> Result<Self, String> {
        Self::create().map_err(|e| format!("输出频谱不可用：{e}"))
    }
    fn create() -> windows::core::Result<Self> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let apartment = Apartment;
            let devices: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
            let id = device_id(&device)?;
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            let mix = Mix(client.GetMixFormat()?);
            let format = *mix.0;
            let mut tag = format.wFormatTag;
            if tag == 0xfffe && format.cbSize >= 22 {
                let extended = *(mix.0 as *const WAVEFORMATEXTENSIBLE);
                let subformat = extended.SubFormat;
                if subformat == GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71) {
                    tag = 3;
                } else if subformat == GUID::from_u128(0x00000001_0000_0010_8000_00aa00389b71) {
                    tag = 1;
                }
            }
            let channels = format.nChannels as usize;
            let bytes = format.wBitsPerSample as usize / 8;
            if channels == 0
                || channels > 8
                || format.nSamplesPerSec < 8000
                || format.nSamplesPerSec > 384000
                || format.nBlockAlign as usize != channels * bytes
                || !((tag == 3 && bytes == 4) || (tag == 1 && [2, 3, 4].contains(&bytes)))
            {
                return Err(windows::core::Error::new(
                    windows::core::HRESULT(0x80070032u32 as i32),
                    "不支持的输出音频格式",
                ));
            }
            client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                1_000_000,
                0,
                mix.0,
                None,
            )?;
            let capture = client.GetService()?;
            client.Start()?;
            Ok(Self {
                client,
                capture,
                devices,
                device_id: id,
                rate: format.nSamplesPerSec,
                channels,
                bytes,
                float: tag == 3,
                buffers: vec![VecDeque::with_capacity(super::N); channels],
                last: Instant::now(),
                checked: Instant::now(),
                _apartment: apartment,
            })
        }
    }
    pub fn read(&mut self) -> Result<Analysis, String> {
        self.read_inner()
            .map_err(|e| format!("输出频谱不可用：{e}"))
    }
    fn read_inner(&mut self) -> windows::core::Result<Analysis> {
        unsafe {
            if self.checked.elapsed() > Duration::from_secs(2) {
                self.checked = Instant::now();
                if device_id(&self.devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?)?
                    != self.device_id
                {
                    return Err(windows::core::Error::new(
                        windows::core::HRESULT(0x80004005u32 as i32),
                        "输出设备已切换",
                    ));
                }
            }
            // Bound each drain even if a driver continues producing packets.
            for _ in 0..64 {
                if self.capture.GetNextPacketSize()? == 0 {
                    break;
                }
                let mut data = std::ptr::null_mut();
                let mut frames = 0;
                let mut flags = 0;
                self.capture
                    .GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
                if frames == 0 {
                    break;
                }
                let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
                if flags & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY.0 as u32 != 0 {
                    for buffer in &mut self.buffers {
                        buffer.clear();
                    }
                }
                let valid = frames <= self.rate && (silent || !data.is_null());
                if valid {
                    for frame in 0..frames as usize {
                        for channel in 0..self.channels {
                            let sample = if silent {
                                0.0
                            } else {
                                let p = data.add((frame * self.channels + channel) * self.bytes);
                                match (self.float, self.bytes) {
                                    (true, 4) => (p as *const f32).read_unaligned(),
                                    (false, 2) => {
                                        (p as *const i16).read_unaligned() as f32 / 32768.0
                                    }
                                    (false, 3) => {
                                        let v = (*p as i32)
                                            | ((*p.add(1) as i32) << 8)
                                            | ((*p.add(2) as i32) << 16);
                                        ((v << 8) >> 8) as f32 / 8388608.0
                                    }
                                    (false, 4) => {
                                        (p as *const i32).read_unaligned() as f32 / 2147483648.0
                                    }
                                    _ => 0.0,
                                }
                            };
                            let buffer = &mut self.buffers[channel];
                            if buffer.len() == super::N {
                                buffer.pop_front();
                            }
                            buffer.push_back(sample);
                        }
                    }
                    self.last = Instant::now();
                }
                self.capture.ReleaseBuffer(frames)?;
            }
            if self.last.elapsed() > Duration::from_millis(150) {
                for buffer in &mut self.buffers {
                    buffer.clear();
                }
            }
            if self.buffers[0].len() < super::N {
                return Ok(Analysis::default());
            }
            Ok(analyze(
                &self
                    .buffers
                    .iter()
                    .map(|v| v.iter().copied().collect())
                    .collect::<Vec<_>>(),
                self.rate,
            ))
        }
    }
}
impl Drop for Reader {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}
