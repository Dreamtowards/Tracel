//! Read-only Windows performance telemetry for the Dynamic Island Status view.

use super::{
    CpuFrequencySnapshot, PerformanceGpu, PerformanceGpuEngine, PerformanceProcess, PerformanceSnapshot,
    PerformanceVolume, RawReading,
};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::{Duration, Instant};
use windows::core::PCWSTR;
use windows::Wdk::Graphics::Direct3D::*;
use windows::Wdk::System::SystemInformation::{NtQuerySystemInformation, SYSTEM_INFORMATION_CLASS};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_DESC1, DXGI_ADAPTER_FLAG_SOFTWARE,
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, FILETIME, LUID},
    NetworkManagement::{
        IpHelper::{FreeMibTable, GetIfTable2},
        Ndis::IfOperStatusUp,
    },
    Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives},
    System::{
        Performance::*,
        ProcessStatus::{GetPerformanceInfo, PERFORMANCE_INFORMATION},
        SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
        Threading::{
            GetActiveProcessorCount, GetSystemTimes, OpenProcess, QueryFullProcessImageNameW,
            ALL_PROCESSOR_GROUPS, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        },
    },
};

const TOP_LIST_LEN: usize = 10;
const EXEC_CACHE_LIMIT: usize = 512;
// pdh.h flag omitted by windows-sys 0.61 metadata.
const PDH_FMT_NOCAP100: u32 = 0x00008000;

type Interfaces = HashMap<u64, [u64; 2]>;

#[derive(Default)]
pub(crate) struct Sampler {
    cpu: Option<[u64; 2]>,
    cores: Option<Vec<[i64; 3]>>,
    net: Option<(Instant, Interfaces)>,
    counters: Option<Counters>,
    frequency: Option<CpuFrequencyReader>,
    gpu: Option<Gpu>,
    gpu_retry: Option<Instant>,
    processes: Option<(Instant, HashMap<(u32, i64), (i64, u64)>)>,
    process_buffer: Vec<u64>,
    executables: HashMap<(u32, i64), Option<String>>,
    volumes: Option<(Instant, Vec<PerformanceVolume>)>,
}

impl Sampler {
    fn read_frequency(&mut self, captured_at_ms: u64) -> CpuFrequencySnapshot {
        if self.frequency.is_none() {
            self.frequency = CpuFrequencyReader::open();
        }
        CpuFrequencySnapshot {
            captured_at_ms,
            cpu_frequency_mhz: self.frequency.as_ref().and_then(CpuFrequencyReader::read),
        }
    }

    pub fn read_frequency_only(&mut self, captured_at_ms: u64) -> CpuFrequencySnapshot {
        // Release process/GPU/disk resources when only the compact widget is visible.
        let frequency = self.frequency.take();
        *self = Self { frequency, ..Default::default() };
        self.read_frequency(captured_at_ms)
    }

    pub fn read(&mut self, now: Instant, captured_at_ms: u64) -> RawReading {
        let mut s = PerformanceSnapshot {
            captured_at_ms,
            ..Default::default()
        };

        let times = cpu_times();
        s.cpu_percent = self
            .cpu
            .zip(times)
            .and_then(|(prev, cur)| cpu_load(prev, cur));
        self.cpu = times;

        let cores = core_times();
        if let (Some(prev), Some(cur)) = (&self.cores, &cores) {
            if prev.len() == cur.len() {
                (s.cores, s.cpu_kernel_percent) = core_loads(prev, cur);
            }
        }
        self.cores = cores;
        s.logical_cores = logical_processors()
            .or_else(|| (!s.cores.is_empty()).then_some(s.cores.len()))
            .unwrap_or(0);

        let mut mem = MEMORYSTATUSEX {
            dwLength: size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if unsafe { GlobalMemoryStatusEx(&mut mem) } != 0 {
            s.memory_used_bytes = Some(mem.ullTotalPhys.saturating_sub(mem.ullAvailPhys));
            s.memory_total_bytes = Some(mem.ullTotalPhys);
        }

        let mut perf = PERFORMANCE_INFORMATION {
            cb: size_of::<PERFORMANCE_INFORMATION>() as u32,
            ..Default::default()
        };
        if unsafe { GetPerformanceInfo(&mut perf, perf.cb) } != 0 {
            let page = perf.PageSize as u64;
            s.memory_cache_bytes = Some(perf.SystemCache as u64 * page);
            s.memory_kernel_bytes = Some(perf.KernelNonpaged as u64 * page);
        }

        if self.counters.is_none() {
            self.counters = Counters::open();
        }
        if let Some(counters) = &self.counters {
            let [read, write, idle, free_bytes] = counters.read();
            s.disk_read_bps = read;
            s.disk_write_bps = write;
            s.disk_active_percent = idle.map(|v| (100.0 - v).clamp(0.0, 100.0));
            s.memory_free_bytes = free_bytes.map(|b| b as u64);
        }
        s.cpu_frequency_mhz = self.read_frequency(captured_at_ms).cpu_frequency_mhz;

        if self.gpu.is_none() && self.gpu_retry.is_none_or(|t| now >= t) {
            self.gpu = Gpu::open();
            self.gpu_retry = Some(now + Duration::from_secs(30));
        }
        if let Some(gpu) = &mut self.gpu {
            match gpu.read(now) {
                Some(data) => s.gpu = Some(data),
                None => self.gpu = None,
            }
        }

        let next_if = interfaces();
        if let (Some((prev_at, prev)), Some((cur, _))) = (&self.net, &next_if) {
            let [rx, tx] = net_rates(prev, cur, now.duration_since(*prev_at).as_secs_f64());
            s.net_rx_bps = rx;
            s.net_tx_bps = tx;
        }
        if let Some((cur, speed)) = &next_if {
            s.net_link_speed_bps = (*speed > 0).then_some(*speed);
            let [rx_total, tx_total] = cur
                .values()
                .fold([0u64, 0u64], |acc, v| [acc[0] + v[0], acc[1] + v[1]]);
            s.net_total_rx_bytes = Some(rx_total);
            s.net_total_tx_bytes = Some(tx_total);
        }
        self.net = next_if.map(|(v, _)| (now, v));

        if self
            .volumes
            .as_ref()
            .is_none_or(|(at, _)| now.duration_since(*at) >= Duration::from_secs(15))
        {
            self.volumes = Some((now, volumes()));
        }
        s.volumes = self
            .volumes
            .as_ref()
            .map(|(_, v)| v.clone())
            .unwrap_or_default();

        self.read_processes(now, &mut s);

        RawReading { snapshot: s }
    }

    fn read_processes(&mut self, now: Instant, s: &mut PerformanceSnapshot) {
        let Some(table) = process_table(&mut self.process_buffer) else {
            return;
        };
        let threads = s.logical_cores.max(1) as f64;
        let elapsed = self
            .processes
            .as_ref()
            .map(|(at, _)| now.duration_since(*at).as_secs_f64());
        let mut programs: HashMap<String, (PerformanceProcess, i64, u64)> = HashMap::new();
        let mut times = HashMap::with_capacity(table.len());

        for entry in table {
            let (cpu, io) = match (&self.processes, elapsed) {
                (Some((_, prev)), Some(secs)) if secs > 0.0 && secs <= 5.0 => {
                    match prev.get(&(entry.pid, entry.created)) {
                        Some((prev_cpu, prev_io)) => (
                            entry.cpu.checked_sub(*prev_cpu).map_or(0.0, |ticks| {
                                (ticks as f64 / (secs * 1e7 * threads) * 100.0).min(100.0) as f32
                            }),
                            entry.io.checked_sub(*prev_io).map_or(0.0, |bytes| {
                                (bytes as f64 / secs) as f32
                            }),
                        ),
                        None => (0.0, 0.0),
                    }
                }
                _ => (0.0, 0.0),
            };
            times.insert((entry.pid, entry.created), (entry.cpu, entry.io));
            let key = entry.name.to_lowercase();
            let slot = programs.entry(key).or_insert_with(|| {
                (
                    PerformanceProcess {
                        name: entry.name.clone(),
                        pid: entry.pid,
                        ..Default::default()
                    },
                    entry.created,
                    0,
                )
            });
            slot.0.cpu_percent += cpu;
            slot.0.io_bytes_per_sec += io;
            slot.0.memory_bytes += entry.memory;
            if entry.memory > slot.2 {
                slot.0.pid = entry.pid;
                slot.1 = entry.created;
                slot.2 = entry.memory;
            }
        }

        let warm = elapsed.is_some();
        self.processes = Some((now, times));

        let mut list: Vec<(PerformanceProcess, i64)> = programs
            .into_values()
            .filter(|(p, _, _)| !p.name.is_empty())
            .map(|(p, created, _)| (p, created))
            .collect();

        list.sort_by(|a, b| b.0.memory_bytes.cmp(&a.0.memory_bytes));
        let mut by_memory: Vec<(PerformanceProcess, i64)> =
            list.iter().take(TOP_LIST_LEN).cloned().collect();

        let mut by_io = Vec::new();
        let mut by_cpu = Vec::new();
        if warm {
            list.sort_by(|a, b| b.0.io_bytes_per_sec.total_cmp(&a.0.io_bytes_per_sec));
            by_io = list
                .iter()
                .take(5)
                .filter(|(p, _)| p.io_bytes_per_sec > 0.0)
                .cloned()
                .collect();
            list.sort_by(|a, b| b.0.cpu_percent.total_cmp(&a.0.cpu_percent));
            by_cpu = list
                .into_iter()
                .take(TOP_LIST_LEN)
                .filter(|(p, _)| p.cpu_percent > 0.0)
                .collect();
        }

        if self.executables.len() > EXEC_CACHE_LIMIT {
            self.executables.clear();
        }
        for (proc_item, created) in by_memory
            .iter_mut()
            .chain(by_cpu.iter_mut())
            .chain(by_io.iter_mut())
        {
            proc_item.executable = self
                .executables
                .entry((proc_item.pid, *created))
                .or_insert_with(|| process_executable(proc_item.pid))
                .clone();
        }

        s.by_memory = by_memory.into_iter().map(|(p, _)| p).collect();
        s.by_cpu = by_cpu.into_iter().map(|(p, _)| p).collect();
        s.by_io = by_io.into_iter().map(|(p, _)| p).collect();
    }
}

fn process_executable(pid: u32) -> Option<String> {
    if pid <= 4 {
        return None;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buffer = [0u16; 1024];
        let mut len = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            buffer.as_mut_ptr(),
            &mut len,
        ) != 0;
        CloseHandle(handle);
        ok.then(|| String::from_utf16_lossy(&buffer[..len as usize]))
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct ProcessorTimes {
    idle: i64,
    kernel: i64,
    user: i64,
    dpc: i64,
    interrupt: i64,
    count: u32,
}

fn core_times() -> Option<Vec<[i64; 3]>> {
    let mut buffer = vec![ProcessorTimes::default(); 256];
    let mut len = 0u32;
    let status = unsafe {
        NtQuerySystemInformation(
            SYSTEM_INFORMATION_CLASS(8),
            buffer.as_mut_ptr().cast(),
            (buffer.len() * size_of::<ProcessorTimes>()) as u32,
            &mut len,
        )
    };
    if status.0 < 0 {
        return None;
    }
    buffer.truncate(len as usize / size_of::<ProcessorTimes>());
    (!buffer.is_empty()).then(|| buffer.iter().map(|t| [t.idle, t.kernel, t.user]).collect())
}

fn core_loads(prev: &[[i64; 3]], cur: &[[i64; 3]]) -> (Vec<f32>, Option<f32>) {
    let (mut kernel_busy, mut all) = (0i64, 0i64);
    let loads = prev
        .iter()
        .zip(cur)
        .map(|(a, b)| {
            let idle = (b[0] - a[0]).max(0);
            let kernel = (b[1] - a[1]).max(0);
            let total = kernel + (b[2] - a[2]).max(0);
            kernel_busy += (kernel - idle).max(0);
            all += total;
            if total > 0 {
                (100.0 * (total - idle).max(0) as f64 / total as f64) as f32
            } else {
                0.0
            }
        })
        .collect();
    (
        loads,
        (all > 0).then(|| (100.0 * kernel_busy as f64 / all as f64) as f32),
    )
}

fn cpu_times() -> Option<[u64; 2]> {
    let (mut idle, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    if unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } == 0 {
        return None;
    }
    let ticks = |v: FILETIME| u64::from(v.dwHighDateTime) << 32 | u64::from(v.dwLowDateTime);
    Some([ticks(idle), ticks(kernel) + ticks(user)])
}

fn cpu_load(prev: [u64; 2], cur: [u64; 2]) -> Option<f32> {
    let total = cur[1].checked_sub(prev[1])?;
    let busy = total.checked_sub(cur[0].checked_sub(prev[0])?)?;
    (total > 0).then(|| (100.0 * busy as f64 / total as f64) as f32)
}

fn logical_processors() -> Option<usize> {
    let count = unsafe { GetActiveProcessorCount(ALL_PROCESSOR_GROUPS) };
    (count > 0).then_some(count as usize)
}

struct ProcessEntry {
    pid: u32,
    created: i64,
    cpu: i64,
    memory: u64,
    io: u64,
    name: String,
}

#[cfg(target_pointer_width = "64")]
fn process_table(buffer: &mut Vec<u64>) -> Option<Vec<ProcessEntry>> {
    const MISMATCH: i32 = 0xC000_0004_u32 as i32;
    if buffer.is_empty() {
        buffer.resize(64 * 1024, 0);
    }
    let mut len = 0u32;
    let mut done = false;
    for _ in 0..4 {
        let status = unsafe {
            NtQuerySystemInformation(
                SYSTEM_INFORMATION_CLASS(5),
                buffer.as_mut_ptr().cast(),
                (buffer.len() * 8) as u32,
                &mut len,
            )
        };
        if status.0 == MISMATCH {
            buffer.resize((len as usize / 8 + 8 * 1024).max(buffer.len() * 2), 0);
            continue;
        }
        if status.0 < 0 {
            return None;
        }
        done = true;
        break;
    }
    if !done {
        return None;
    }
    let bytes = unsafe {
        std::slice::from_raw_parts(
            buffer.as_ptr().cast::<u8>(),
            (len as usize).min(buffer.len() * 8),
        )
    };
    let read = |at: usize, offset: usize, width: usize| -> Option<u64> {
        let slice = bytes.get(at + offset..at + offset + width)?;
        let mut raw = [0u8; 8];
        raw[..width].copy_from_slice(slice);
        Some(u64::from_le_bytes(raw))
    };
    let mut entries = Vec::with_capacity(512);
    let mut at = 0usize;
    loop {
        let next = read(at, 0, 4)? as usize;
        let pid = read(at, 80, 8)? as u32;
        if pid != 0 {
            let chars = read(at, 56, 2)? as usize / 2;
            let pointer = read(at, 64, 8)? as usize;
            let start = bytes.as_ptr() as usize;
            let inside = pointer >= start && pointer + chars * 2 <= start + bytes.len();
            let name = if !inside || chars == 0 {
                String::new()
            } else {
                String::from_utf16_lossy(unsafe {
                    std::slice::from_raw_parts(pointer as *const u16, chars)
                })
            };
            let name = match name.len().checked_sub(4) {
                Some(cut) if name.get(cut..).is_some_and(|ext| ext.eq_ignore_ascii_case(".exe")) => {
                    name[..cut].to_string()
                }
                _ => name,
            };
            entries.push(ProcessEntry {
                pid,
                created: read(at, 32, 8)? as i64,
                cpu: read(at, 40, 8)? as i64 + read(at, 48, 8)? as i64,
                memory: read(at, 8, 8)?,
                io: read(at, 0xE8, 8)? + read(at, 0xF0, 8)?,
                name,
            });
        }
        if next == 0 {
            break;
        }
        at += next;
    }
    Some(entries)
}

#[cfg(not(target_pointer_width = "64"))]
fn process_table(_: &mut Vec<u64>) -> Option<Vec<ProcessEntry>> {
    None
}

fn volumes() -> Vec<PerformanceVolume> {
    let mask = unsafe { GetLogicalDrives() };
    (0..26u8)
        .filter(|i| mask & (1 << i) != 0)
        .filter_map(|i| {
            let letter = (b'A' + i) as char;
            let root: Vec<u16> = format!("{letter}:\\").encode_utf16().chain([0]).collect();
            if unsafe { GetDriveTypeW(root.as_ptr()) } != 3 {
                return None;
            }
            let (mut total, mut free) = (0u64, 0u64);
            if unsafe { GetDiskFreeSpaceExW(root.as_ptr(), std::ptr::null_mut(), &mut total, &mut free) } == 0 {
                return None;
            }
            (total > 0).then(|| PerformanceVolume {
                letter: letter.to_string(),
                used_bytes: total.saturating_sub(free),
                total_bytes: total,
            })
        })
        .collect()
}

fn interfaces() -> Option<(Interfaces, u64)> {
    let mut table = std::ptr::null_mut();
    if unsafe { GetIfTable2(&mut table) } != 0 || table.is_null() {
        return None;
    }
    let rows = unsafe {
        std::slice::from_raw_parts((*table).Table.as_ptr(), (*table).NumEntries as usize)
    };
    let mut counters = HashMap::new();
    let mut speed = 0u64;
    for row in rows {
        if row.OperStatus == IfOperStatusUp
            && (row.InterfaceAndOperStatusFlags._bitfield & 3) == 1
            && row.Type != 24
        {
            counters.insert(unsafe { row.InterfaceLuid.Value }, [row.InOctets, row.OutOctets]);
            if row.ReceiveLinkSpeed < u64::MAX {
                speed = speed.max(row.ReceiveLinkSpeed);
            }
        }
    }
    unsafe { FreeMibTable(table.cast()) };
    Some((counters, speed))
}

fn net_rates(prev: &Interfaces, cur: &Interfaces, secs: f64) -> [Option<f32>; 2] {
    if secs <= 0.0 || secs > 5.0 {
        return [None; 2];
    }
    std::array::from_fn(|i| {
        let mut changes = cur
            .iter()
            .filter_map(|(key, bytes)| bytes[i].checked_sub(prev.get(key)?[i]))
            .peekable();
        if changes.peek().is_none() {
            return None;
        }
        Some((changes.map(|n| n as f64).sum::<f64>() / secs) as f32)
    })
}

struct Counters {
    query: PDH_HQUERY,
    counters: [PDH_HCOUNTER; 4],
}

impl Counters {
    fn open() -> Option<Self> {
        let mut query = std::ptr::null_mut();
        if unsafe { PdhOpenQueryW(std::ptr::null(), 0, &mut query) } != 0 {
            return None;
        }
        let mut c = Self {
            query,
            counters: [std::ptr::null_mut(); 4],
        };
        let names = [
            windows_sys::core::w!("\\PhysicalDisk(_Total)\\Disk Read Bytes/sec"),
            windows_sys::core::w!("\\PhysicalDisk(_Total)\\Disk Write Bytes/sec"),
            windows_sys::core::w!("\\PhysicalDisk(_Total)\\% Idle Time"),
            windows_sys::core::w!("\\Memory\\Free & Zero Page List Bytes"),
        ];
        for (slot, name) in c.counters.iter_mut().zip(names) {
            unsafe { PdhAddEnglishCounterW(c.query, name, 0, slot) };
        }
        Some(c)
    }

    fn read(&self) -> [Option<f32>; 4] {
        if unsafe { PdhCollectQueryData(self.query) } != 0 {
            return [None; 4];
        }
        self.counters.map(formatted_counter)
    }
}

fn formatted_counter(counter: PDH_HCOUNTER) -> Option<f32> {
    let mut value = PDH_FMT_COUNTERVALUE::default();
    if counter.is_null()
        || unsafe {
            PdhGetFormattedCounterValue(counter, PDH_FMT_DOUBLE | PDH_FMT_NOCAP100, std::ptr::null_mut(), &mut value)
        } != 0
        || value.CStatus > 1
    {
        return None;
    }
    let reading = unsafe { value.Anonymous.doubleValue } as f32;
    (reading.is_finite() && reading >= 0.0).then_some(reading)
}

struct CpuFrequencyReader {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
}

impl CpuFrequencyReader {
    fn open() -> Option<Self> {
        let mut reader = Self { query: std::ptr::null_mut(), counter: std::ptr::null_mut() };
        if unsafe { PdhOpenQueryW(std::ptr::null(), 0, &mut reader.query) } != 0 {
            return None;
        }
        if unsafe {
            PdhAddEnglishCounterW(reader.query,
                windows_sys::core::w!("\\Processor Information(_Total)\\Actual Frequency"),
                0, &mut reader.counter)
        } != 0 {
            return None;
        }
        Some(reader)
    }

    fn read(&self) -> Option<f32> {
        if unsafe { PdhCollectQueryData(self.query) } != 0 { return None; }
        // Never substitute the fixed nominal CurrentMhz value.
        formatted_counter(self.counter).filter(|mhz| *mhz > 0.0)
    }
}

impl Drop for CpuFrequencyReader {
    fn drop(&mut self) {
        if !self.query.is_null() { unsafe { PdhCloseQuery(self.query); } }
    }
}

impl Drop for Counters {
    fn drop(&mut self) {
        if !self.query.is_null() {
            unsafe { PdhCloseQuery(self.query) };
        }
    }
}

fn to_wdk_luid(luid: LUID) -> windows::Win32::Foundation::LUID {
    windows::Win32::Foundation::LUID {
        LowPart: luid.LowPart,
        HighPart: luid.HighPart,
    }
}

fn query_stat(
    luid: LUID,
    kind: D3DKMT_QUERYSTATISTICS_TYPE,
    index: u32,
) -> Option<D3DKMT_QUERYSTATISTICS_RESULT> {
    let mut q = D3DKMT_QUERYSTATISTICS {
        Type: kind,
        AdapterLuid: to_wdk_luid(luid),
        ..Default::default()
    };
    if kind == D3DKMT_QUERYSTATISTICS_NODE {
        q.Anonymous.QueryNode.NodeId = index;
    }
    if kind == D3DKMT_QUERYSTATISTICS_SEGMENT {
        q.Anonymous.QuerySegment.SegmentId = index;
    }
    unsafe { D3DKMTQueryStatistics(&raw mut q) }
        .is_ok()
        .then_some(q.QueryResult)
}

fn engine_active(luid: LUID) -> bool {
    let Some(info) = query_stat(luid, D3DKMT_QUERYSTATISTICS_ADAPTER, 0) else {
        return false;
    };
    let nodes = unsafe { info.AdapterInformation.NodeCount };
    (0..nodes).any(|i| {
        query_stat(luid, D3DKMT_QUERYSTATISTICS_NODE, i)
            .is_some_and(|r| unsafe { r.NodeInformation.GlobalInformation.RunningTime } > 0)
    })
}

fn luid_key(luid: LUID) -> String {
    format!("luid_0x{:08x}_0x{:08x}", luid.HighPart as u32, luid.LowPart)
}

fn engine_counter_luids() -> Option<HashSet<String>> {
    let path = windows_sys::core::w!("\\GPU Engine(*)\\Running Time");
    let mut len = 0u32;
    let status = unsafe { PdhExpandWildCardPathW(std::ptr::null(), path, std::ptr::null_mut(), &mut len, 0) };
    if (status != PDH_MORE_DATA && status != 0) || len == 0 {
        return None;
    }
    let mut buffer = vec![0u16; len as usize + 2];
    len = buffer.len() as u32;
    if unsafe { PdhExpandWildCardPathW(std::ptr::null(), path, buffer.as_mut_ptr(), &mut len, 0) } != 0 {
        return None;
    }
    let luids: HashSet<String> = buffer
        .split(|&c| c == 0)
        .filter_map(|p| {
            let p = String::from_utf16_lossy(p).to_ascii_lowercase();
            let start = p.find("luid_0x")?;
            p.get(start..start + "luid_0x00000000_0x00000000".len())
                .map(str::to_string)
        })
        .collect();
    (!luids.is_empty()).then_some(luids)
}

struct EngineCounter {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
    luid: String,
    buffer: Vec<u64>,
}

impl EngineCounter {
    fn open(luid: LUID) -> Option<Self> {
        let mut query = std::ptr::null_mut();
        if unsafe { PdhOpenQueryW(std::ptr::null(), 0, &mut query) } != 0 {
            return None;
        }
        let mut counter = std::ptr::null_mut();
        if unsafe {
            PdhAddEnglishCounterW(
                query,
                windows_sys::core::w!("\\GPU Engine(*)\\Utilization Percentage"),
                0,
                &mut counter,
            )
        } != 0
        {
            unsafe { PdhCloseQuery(query) };
            return None;
        }
        unsafe { PdhCollectQueryData(query) };
        Some(Self {
            query,
            counter,
            luid: luid_key(luid),
            buffer: Vec::new(),
        })
    }

    fn samples(&mut self) -> Option<Vec<(String, f64)>> {
        if unsafe { PdhCollectQueryData(self.query) } != 0 {
            return None;
        }
        let (mut bytes, mut count) = (0u32, 0u32);
        let status = unsafe {
            PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_DOUBLE,
                &mut bytes,
                &mut count,
                std::ptr::null_mut(),
            )
        };
        if status != PDH_MORE_DATA || bytes == 0 {
            return None;
        }
        self.buffer.resize((bytes as usize).div_ceil(8), 0);
        let items = self.buffer.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
        if unsafe {
            PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut bytes, &mut count, items)
        } != 0
        {
            return None;
        }
        let items = unsafe { std::slice::from_raw_parts(items, count as usize) };
        Some(
            items
                .iter()
                .filter(|i| i.FmtValue.CStatus <= 1)
                .filter_map(|i| {
                    let s = unsafe { PCWSTR(i.szName).to_string() }.ok()?;
                    Some((s, unsafe { i.FmtValue.Anonymous.doubleValue }))
                })
                .collect(),
        )
    }

    fn read(&mut self) -> Option<(f32, Vec<PerformanceGpuEngine>)> {
        let samples = self.samples()?;
        engine_loads(samples.iter().map(|(n, v)| (n.as_str(), *v)), &self.luid)
    }
}

impl Drop for EngineCounter {
    fn drop(&mut self) {
        if !self.query.is_null() {
            unsafe { PdhCloseQuery(self.query) };
        }
    }
}

fn engine_kind(engtype: &str) -> Option<&'static str> {
    match engtype {
        "3d" => Some("3D"),
        "videodecode" => Some("视频解码"),
        "videoencode" => Some("视频编码"),
        "videoprocessing" => Some("视频处理"),
        "copy" => Some("复制"),
        t if t.starts_with("compute") => Some("计算"),
        _ => None,
    }
}

fn engine_loads<'a>(
    samples: impl Iterator<Item = (&'a str, f64)>,
    luid: &str,
) -> Option<(f32, Vec<PerformanceGpuEngine>)> {
    let mut engines: BTreeMap<(u32, u32), (String, f64)> = BTreeMap::new();
    for (name, value) in samples {
        let name = name.to_ascii_lowercase();
        let Some(rest) = name.find(luid).map(|i| &name[i + luid.len()..]) else {
            continue;
        };
        let mut parts = rest.trim_start_matches('_').split('_');
        let (Some("phys"), Some(phys), Some("eng"), Some(eng), Some("engtype")) = (
            parts.next(),
            parts.next(),
            parts.next(),
            parts.next(),
            parts.next(),
        ) else {
            continue;
        };
        let (Ok(phys), Ok(eng)) = (phys.parse::<u32>(), eng.parse::<u32>()) else {
            continue;
        };
        let engtype = parts.collect::<Vec<_>>().join("_");
        let entry = engines.entry((phys, eng)).or_insert_with(|| (engtype, 0.0));
        if value.is_finite() && value > 0.0 {
            entry.1 += value;
        }
    }
    if engines.is_empty() {
        return None;
    }
    let mut kinds: Vec<PerformanceGpuEngine> = Vec::new();
    let mut total = 0f32;
    for (engtype, load) in engines.values() {
        let load = load.clamp(0.0, 100.0) as f32;
        total = total.max(load);
        let Some(kind) = engine_kind(engtype) else {
            continue;
        };
        match kinds.iter_mut().find(|e| e.name == kind) {
            Some(existing) => existing.utilization_percent = existing.utilization_percent.max(load),
            None => kinds.push(PerformanceGpuEngine {
                name: kind.to_string(),
                utilization_percent: load,
            }),
        }
    }
    Some((total, kinds))
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct GpuCandidate {
    dedicated: u64,
    counters: bool,
    active: bool,
    outputs: bool,
}

fn pick_gpu(candidates: &[GpuCandidate]) -> Option<usize> {
    (0..candidates.len()).max_by_key(|&i| {
        let c = &candidates[i];
        (
            c.dedicated,
            c.counters,
            c.active,
            c.outputs,
            std::cmp::Reverse(i),
        )
    })
}

struct Gpu {
    luid: LUID,
    handle: Option<u32>,
    nodes: u32,
    segments: u32,
    capacity: u64,
    shared: u64,
    engines: Vec<Option<&'static str>>,
    name: String,
    previous: Option<(Instant, Vec<i64>)>,
    counter: Option<EngineCounter>,
}

impl Gpu {
    fn open() -> Option<Self> {
        let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1() }.ok()?;
        let adapters: Vec<(DXGI_ADAPTER_DESC1, bool)> = (0..)
            .map_while(|i| unsafe { factory.EnumAdapters1(i) }.ok())
            .filter_map(|a| {
                Some((
                    unsafe { a.GetDesc1() }.ok()?,
                    unsafe { a.EnumOutputs(0) }.is_ok(),
                ))
            })
            .filter(|(d, _)| d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 == 0)
            .collect();
        let counted = engine_counter_luids();
        let candidates: Vec<GpuCandidate> = adapters
            .iter()
            .map(|(d, outputs)| {
                let luid = LUID {
                    LowPart: d.AdapterLuid.LowPart,
                    HighPart: d.AdapterLuid.HighPart,
                };
                GpuCandidate {
                    dedicated: d.DedicatedVideoMemory as u64,
                    counters: counted
                        .as_ref()
                        .is_none_or(|luids| luids.contains(&luid_key(luid))),
                    active: engine_active(luid),
                    outputs: *outputs,
                }
            })
            .collect();
        let chosen = pick_gpu(&candidates)?;
        let desc = adapters[chosen].0;
        let luid = LUID {
            LowPart: desc.AdapterLuid.LowPart,
            HighPart: desc.AdapterLuid.HighPart,
        };
        let name = String::from_utf16_lossy(
            &desc.Description[..desc
                .Description
                .iter()
                .position(|&n| n == 0)
                .unwrap_or(desc.Description.len())],
        );
        let mut gpu = Self {
            luid,
            handle: None,
            nodes: 0,
            segments: 0,
            capacity: desc.DedicatedVideoMemory as u64,
            shared: desc.SharedSystemMemory as u64,
            engines: Vec::new(),
            name,
            previous: None,
            counter: EngineCounter::open(luid),
        };
        let info = unsafe { query_stat(luid, D3DKMT_QUERYSTATISTICS_ADAPTER, 0)?.AdapterInformation };
        gpu.nodes = info.NodeCount;
        gpu.segments = info.NbSegments;
        let mut open = D3DKMT_OPENADAPTERFROMLUID {
            AdapterLuid: to_wdk_luid(gpu.luid),
            hAdapter: 0,
        };
        if unsafe { D3DKMTOpenAdapterFromLuid(&mut open) }.is_ok() {
            gpu.handle = Some(open.hAdapter);
            gpu.engines = (0..gpu.nodes).map(|i| gpu.engine(i)).collect();
        }
        Some(gpu)
    }

    fn engine(&self, node: u32) -> Option<&'static str> {
        let mut meta = D3DKMT_NODEMETADATA {
            NodeOrdinalAndAdapterIndex: node,
            ..Default::default()
        };
        let mut q = D3DKMT_QUERYADAPTERINFO {
            hAdapter: self.handle?,
            Type: KMTQAITYPE_NODEMETADATA,
            pPrivateDriverData: (&raw mut meta).cast(),
            PrivateDriverDataSize: size_of_val(&meta) as u32,
        };
        unsafe { D3DKMTQueryAdapterInfo(&mut q) }
            .is_ok()
            .then_some(())?;
        let (kind, name) = (meta.NodeData.EngineType, meta.NodeData.FriendlyName);
        let friendly = String::from_utf16_lossy(
            &name[..name.iter().position(|&n| n == 0).unwrap_or(name.len())],
        );
        match kind {
            DXGK_ENGINE_TYPE_3D => Some("3D"),
            DXGK_ENGINE_TYPE_VIDEO_DECODE => Some("视频解码"),
            DXGK_ENGINE_TYPE_VIDEO_ENCODE => Some("视频编码"),
            DXGK_ENGINE_TYPE_VIDEO_PROCESSING => Some("视频处理"),
            DXGK_ENGINE_TYPE_COPY => Some("复制"),
            DXGK_ENGINE_TYPE_OTHER if friendly.to_lowercase().starts_with("compute") => {
                Some("计算")
            }
            _ => None,
        }
    }

    fn read(&mut self, now: Instant) -> Option<PerformanceGpu> {
        let times: Vec<i64> = (0..self.nodes)
            .map(|i| {
                Some(unsafe {
                    query_stat(self.luid, D3DKMT_QUERYSTATISTICS_NODE, i)?
                        .NodeInformation
                        .GlobalInformation
                        .RunningTime
                })
            })
            .collect::<Option<Vec<_>>>()?;

        let mut util: Option<f32> = None;
        let mut engines: Vec<PerformanceGpuEngine> = Vec::new();

        if let Some((at, prev)) = &self.previous {
            let interval = now.duration_since(*at).as_secs_f64();
            if interval > 0.0 && interval <= 5.0 {
                let loads: Vec<Option<f32>> = times
                    .iter()
                    .zip(prev)
                    .map(|(a, b)| {
                        a.checked_sub(*b)
                            .filter(|n| *n >= 0)
                            .map(|ticks| (ticks as f64 / (1e5 * interval)).clamp(0.0, 100.0) as f32)
                    })
                    .collect();
                util = loads.iter().flatten().copied().reduce(f32::max);
                for (load, kind) in loads.iter().zip(&self.engines) {
                    let (Some(load), Some(kind)) = (load, kind) else {
                        continue;
                    };
                    match engines.iter_mut().find(|e| e.name == *kind) {
                        Some(existing) => {
                            existing.utilization_percent = existing.utilization_percent.max(*load)
                        }
                        None => engines.push(PerformanceGpuEngine {
                            name: (*kind).to_string(),
                            utilization_percent: *load,
                        }),
                    }
                }
            }
        }
        self.previous = Some((now, times));

        if let Some((total, kinds)) = self.counter.as_mut().and_then(EngineCounter::read) {
            util = Some(total);
            engines = kinds;
        }

        let dedicated_used_bytes = (self.capacity > 0)
            .then(|| {
                (0..self.segments)
                    .map(|i| {
                        Some(unsafe {
                            query_stat(self.luid, D3DKMT_QUERYSTATISTICS_SEGMENT, i)?
                                .SegmentInformation
                        })
                    })
                    .try_fold(0u64, |total, seg| {
                        let s = seg?;
                        Some(total + if s.Aperture == 0 { s.BytesResident } else { 0 })
                    })
            })
            .flatten();

        let shared_used_bytes = (self.shared > 0)
            .then(|| {
                (0..self.segments)
                    .map(|i| {
                        Some(unsafe {
                            query_stat(self.luid, D3DKMT_QUERYSTATISTICS_SEGMENT, i)?
                                .SegmentInformation
                        })
                    })
                    .try_fold(0u64, |total, seg| {
                        let s = seg?;
                        Some(total + if s.Aperture != 0 { s.BytesResident } else { 0 })
                    })
            })
            .flatten();

        let mut temperature_c = None;
        if let Some(handle) = self.handle {
            let mut perf = D3DKMT_ADAPTER_PERFDATA::default();
            let mut q = D3DKMT_QUERYADAPTERINFO {
                hAdapter: handle,
                Type: KMTQAITYPE_ADAPTERPERFDATA,
                pPrivateDriverData: (&raw mut perf).cast(),
                PrivateDriverDataSize: size_of_val(&perf) as u32,
            };
            if unsafe { D3DKMTQueryAdapterInfo(&mut q) }.is_ok()
                && (1..1300).contains(&perf.Temperature)
            {
                temperature_c = Some(perf.Temperature as f32 / 10.0);
            }
        }

        Some(PerformanceGpu {
            name: self.name.clone(),
            utilization_percent: util,
            temperature_c,
            dedicated_used_bytes,
            dedicated_total_bytes: (self.capacity > 0).then_some(self.capacity),
            shared_used_bytes,
            shared_total_bytes: (self.shared > 0).then_some(self.shared),
            engines,
        })
    }
}

impl Drop for Gpu {
    fn drop(&mut self) {
        if let Some(h) = self.handle {
            let _ = unsafe { D3DKMTCloseAdapter(&D3DKMT_CLOSEADAPTER { hAdapter: h }) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_loads_sums_processes_per_engine_and_filters_luid() {
        let luid = "luid_0x00000000_0x00010375";
        let samples = [
            ("pid_100_luid_0x00000000_0x00010375_phys_0_eng_0_engtype_3D", 50.0),
            ("pid_200_luid_0x00000000_0x00010375_phys_0_eng_0_engtype_3D", 31.0),
            ("pid_200_luid_0x00000000_0x00010375_phys_0_eng_1_engtype_VideoDecode", 10.5),
            ("pid_300_luid_0x00000000_0x00010375_phys_0_eng_2_engtype_Copy", 2.0),
            ("pid_300_luid_0x00000000_0x0001c4b0_phys_0_eng_0_engtype_3D", 99.0),
        ];
        let (total, kinds) = engine_loads(samples.into_iter(), luid).unwrap();
        assert_eq!(total, 81.0);
        assert_eq!(kinds.len(), 3);
        assert_eq!(kinds[0].name, "3D");
        assert_eq!(kinds[0].utilization_percent, 81.0);
    }

    #[test]
    fn adapter_pick_prefers_dedicated_with_counters_and_active_engines() {
        let card = |dedicated: u64, active: bool, outputs: bool| GpuCandidate {
            dedicated,
            counters: true,
            active,
            outputs,
        };
        let copy = |dedicated: u64| GpuCandidate {
            dedicated,
            counters: false,
            active: true,
            outputs: false,
        };
        assert_eq!(pick_gpu(&[copy(128), card(128, true, false)]), Some(1));
        assert_eq!(pick_gpu(&[card(128, true, true), card(4096, false, false)]), Some(1));
        assert_eq!(pick_gpu(&[]), None);
    }

    #[test]
    fn windows_performance_sampler_reads_live_metrics_and_processes() {
        let mut sampler = Sampler::default();
        let first = sampler.read(Instant::now(), 1000).snapshot;
        assert!(first.cpu_percent.is_none());
        std::thread::sleep(Duration::from_millis(500));
        let second = sampler.read(Instant::now(), 1500).snapshot;
        assert!(second.cpu_percent.is_some_and(|v| (0.0..=100.0).contains(&v)));
        assert!(!second.cores.is_empty());
        assert!(second.memory_total_bytes.is_some_and(|t| t > 0));
        assert!(!second.volumes.is_empty());
        assert!(!second.by_memory.is_empty());
        if let Some(mhz) = second.cpu_frequency_mhz {
            assert!(mhz.is_finite() && mhz > 0.0);
            eprintln!("Windows Actual Frequency: {:.3} GHz", mhz / 1000.0);
        }
        let frequency_query = sampler.frequency.as_ref().map(|reader| reader.query);
        let compact = sampler.read_frequency_only(1600);
        assert_eq!(compact.captured_at_ms, 1600);
        assert_eq!(sampler.frequency.as_ref().map(|reader| reader.query), frequency_query);
        assert!(sampler.cpu.is_none() && sampler.cores.is_none());
        assert!(sampler.counters.is_none() && sampler.gpu.is_none());
        assert!(sampler.processes.is_none() && sampler.volumes.is_none());
    }
}
