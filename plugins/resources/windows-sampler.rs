use std::collections::{HashMap, VecDeque};
use std::ffi::c_void;
use std::io::{self, Write};
use std::mem::{size_of, zeroed};
use std::ptr::null_mut;
use std::slice;

type Handle = *mut c_void;
const INVALID_HANDLE: Handle = -1isize as Handle;
const SNAP_PROCESS: u32 = 2;
const QUERY_LIMITED: u32 = 0x1000;
const NO_MORE_FILES: u32 = 18;
const PROCESS_COMMAND_LINE_INFORMATION: u32 = 60;
const STATUS_INFO_LENGTH_MISMATCH: i32 = 0xC000_0004u32 as i32;
const MAX_CMD_BUF_BYTES: usize = 65536;
const MAX_SYSTEM_ROWS: usize = 8192;
const MAX_TREE_ROWS: usize = 256;

#[repr(C)]
struct ProcessEntry {
    size: u32,
    count: u32,
    pid: u32,
    heap: usize,
    module: u32,
    threads: u32,
    ppid: u32,
    priority: i32,
    flags: u32,
    name: [u16; 260],
}

#[repr(C)]
struct UnicodeString {
    length: u16,
    maximum_length: u16,
    buffer: *const u16,
}

#[derive(Default)]
#[repr(C)]
struct FileTime {
    low: u32,
    high: u32,
}

impl FileTime {
    fn ticks(&self) -> u64 {
        (u64::from(self.high) << 32) | u64::from(self.low)
    }
}

#[repr(C)]
struct Memory {
    size: u32,
    faults: u32,
    peak_working_set: usize,
    working_set: usize,
    peak_paged_pool: usize,
    paged_pool: usize,
    peak_nonpaged_pool: usize,
    nonpaged_pool: usize,
    pagefile: usize,
    peak_pagefile: usize,
    private_commit: usize,
    private_working_set: usize,
    shared_commit: u64,
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> Handle;
    fn Process32FirstW(snapshot: Handle, entry: *mut ProcessEntry) -> i32;
    fn Process32NextW(snapshot: Handle, entry: *mut ProcessEntry) -> i32;
    fn GetLastError() -> u32;
    fn GetCurrentProcessId() -> u32;
    fn CloseHandle(handle: Handle) -> i32;
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
    fn GetProcessTimes(
        handle: Handle,
        created: *mut FileTime,
        exit: *mut FileTime,
        kernel: *mut FileTime,
        user: *mut FileTime,
    ) -> i32;
    fn K32GetProcessMemoryInfo(handle: Handle, counters: *mut c_void, size: u32) -> i32;
}

#[link(name = "ntdll")]
unsafe extern "system" {
    fn NtQueryInformationProcess(
        process_handle: Handle,
        process_information_class: u32,
        process_information: *mut c_void,
        process_information_length: u32,
        return_length: *mut u32,
    ) -> i32;
}

struct OwnedHandle(Handle);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

struct Entry {
    pid: u32,
    ppid: u32,
    name: String,
}

struct Sample {
    created: u64,
    cpu: u64,
    resident: Option<usize>,
    private_commit: Option<usize>,
    private_resident: Option<usize>,
    cmd_kind: String,
}

fn read_command_line_lower(handle: Handle) -> Option<String> {
    let mut words = vec![0u64; 1024]; // 8 KiB initial 8-byte-aligned buffer
    let mut ret_len: u32 = 0;
    let mut status = unsafe {
        NtQueryInformationProcess(
            handle,
            PROCESS_COMMAND_LINE_INFORMATION,
            words.as_mut_ptr().cast(),
            (words.len() * size_of::<u64>()) as u32,
            &mut ret_len,
        )
    };
    if status == STATUS_INFO_LENGTH_MISMATCH
        && (ret_len as usize) > words.len() * size_of::<u64>()
        && (ret_len as usize) <= MAX_CMD_BUF_BYTES
    {
        words.resize((ret_len as usize).div_ceil(size_of::<u64>()), 0);
        status = unsafe {
            NtQueryInformationProcess(
                handle,
                PROCESS_COMMAND_LINE_INFORMATION,
                words.as_mut_ptr().cast(),
                (words.len() * size_of::<u64>()) as u32,
                &mut ret_len,
            )
        };
    }
    if status < 0 || words.len() * size_of::<u64>() < size_of::<UnicodeString>() {
        return None;
    }
    let us: &UnicodeString = unsafe { &*(words.as_ptr().cast::<UnicodeString>()) };
    let byte_len = usize::from(us.length);
    if us.buffer.is_null() || byte_len == 0 || byte_len % 2 != 0 {
        return None;
    }
    let buf_start = words.as_ptr() as usize;
    let buf_end = buf_start.saturating_add(words.len() * size_of::<u64>());
    let str_start = us.buffer as usize;
    let str_end = str_start.saturating_add(byte_len);
    if str_start < buf_start.saturating_add(size_of::<UnicodeString>()) || str_end > buf_end {
        return None;
    }
    let utf16 = unsafe { slice::from_raw_parts(us.buffer, byte_len / 2) };
    Some(String::from_utf16_lossy(utf16).to_ascii_lowercase())
}

fn extract_renderer_client_id(cmd: &str) -> Option<u32> {
    let marker = "--renderer-client-id=";
    let idx = cmd.find(marker)?;
    let digits: String = cmd[idx + marker.len()..]
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .take(6)
        .collect();
    if digits.is_empty() {
        None
    } else {
        digits.parse::<u32>().ok()
    }
}

/// Classifies command line strictly in memory and returns ONLY a bounded safe enum token.
/// Never emits file paths, user names, workspace roots, or arguments.
fn classify_cmd_token(cmd_opt: Option<&str>) -> String {
    let Some(cmd) = cmd_opt else {
        return "unknown".to_owned();
    };
    if cmd.contains("--type=gpu-process") {
        return "chromium-gpu".to_owned();
    }
    if cmd.contains("--type=crashpad-handler") {
        return "chromium-crashpad".to_owned();
    }
    if cmd.contains("--type=utility") {
        if cmd.contains("17 os market search") || cmd.contains("market-search-worker") {
            return "market-search".to_owned();
        }
        if cmd.contains("network.mojom.networkservice") {
            return "chromium-network".to_owned();
        }
        if cmd.contains("storage.mojom.storageservice") {
            return "chromium-storage".to_owned();
        }
        if cmd.contains("audio.mojom.audioservice") {
            return "chromium-audio".to_owned();
        }
        if cmd.contains("node.mojom.nodeservice") {
            return "electron-utility-node".to_owned();
        }
        return "chromium-utility".to_owned();
    }
    if cmd.contains("--type=renderer") {
        if let Some(cid) = extract_renderer_client_id(cmd) {
            return format!("chromium-renderer:{cid}");
        }
        return "chromium-renderer".to_owned();
    }
    if !cmd.contains("--type=") && (cmd.contains("worker.mjs") || cmd.contains("worker.js") || cmd.contains("plugin-runtime")) {
        return "plugin-worker".to_owned();
    }
    "no-chromium-type".to_owned()
}

fn finalize_kind(
    pid: u32,
    root: u32,
    worker: u32,
    sampler: u32,
    exe_name: &str,
    root_name: &str,
    cmd_token: &str,
) -> &'static str {
    if pid == root {
        return "host-main";
    }
    if pid == worker {
        return "self-worker";
    }
    if pid == sampler {
        return "self-sampler";
    }
    match cmd_token {
        "chromium-gpu" => return "chromium-gpu",
        "chromium-crashpad" => return "chromium-crashpad",
        "market-search" => return "market-search",
        "chromium-network" => return "chromium-network",
        "chromium-storage" => return "chromium-storage",
        "chromium-audio" => return "chromium-audio",
        "electron-utility-node" => return "electron-utility-node",
        "chromium-utility" => return "chromium-utility",
        "plugin-worker" => return "plugin-worker",
        _ => {}
    }
    if cmd_token.starts_with("chromium-renderer") {
        return "chromium-renderer";
    }
    let lower = exe_name.to_ascii_lowercase();
    if lower == root_name.to_ascii_lowercase() && cmd_token == "no-chromium-type" {
        return "plugin-worker";
    }
    match lower.as_str() {
        "conhost.exe" | "openconsole.exe" => "win-conhost",
        "git.exe" => "tool-git",
        "git-remote-https.exe" | "git-remote-http.exe" => "tool-git-remote",
        "git-lfs.exe" => "tool-git-lfs",
        "bash.exe" | "sh.exe" => "tool-posix-shell",
        "node.exe" => "tool-node",
        "rg.exe" => "tool-ripgrep",
        "claude.exe" => "agent-claude",
        "codex.exe" => "agent-codex",
        "powershell.exe" | "pwsh.exe" | "cmd.exe" => "tool-shell",
        "7z.exe" | "7za.exe" | "tar.exe" => "tool-archive",
        _ => "tool-external",
    }
}

fn read_inventory() -> Result<HashMap<u32, Entry>, &'static str> {
    let raw = unsafe { CreateToolhelp32Snapshot(SNAP_PROCESS, 0) };
    if raw == INVALID_HANDLE {
        return Err("process_inventory_unavailable");
    }
    let snapshot = OwnedHandle(raw);
    let mut entry: ProcessEntry = unsafe { zeroed() };
    entry.size = size_of::<ProcessEntry>() as u32;
    let mut valid = unsafe { Process32FirstW(snapshot.0, &mut entry) };
    let mut entries = HashMap::new();
    while valid != 0 {
        if entries.len() == MAX_SYSTEM_ROWS {
            return Err("process_inventory_limit");
        }
        if entry.pid != 0 {
            let end = entry
                .name
                .iter()
                .position(|x| *x == 0)
                .unwrap_or(entry.name.len());
            let name = String::from_utf16_lossy(&entry.name[..end])
                .chars()
                .take(96)
                .map(|c| {
                    if c.is_control() || c == '/' || c == '\\' {
                        '_'
                    } else {
                        c
                    }
                })
                .collect();
            entries.insert(
                entry.pid,
                Entry {
                    pid: entry.pid,
                    ppid: entry.ppid,
                    name,
                },
            );
        }
        valid = unsafe { Process32NextW(snapshot.0, &mut entry) };
    }
    if unsafe { GetLastError() } != NO_MORE_FILES || entries.is_empty() {
        return Err("process_inventory_incomplete");
    }
    Ok(entries)
}

fn sample(pid: u32) -> Option<Sample> {
    let raw = unsafe { OpenProcess(QUERY_LIMITED, 0, pid) };
    if raw == null_mut() {
        return None;
    }
    let handle = OwnedHandle(raw);
    let (mut created, mut exit, mut kernel, mut user) = (
        FileTime::default(),
        FileTime::default(),
        FileTime::default(),
        FileTime::default(),
    );
    if unsafe { GetProcessTimes(handle.0, &mut created, &mut exit, &mut kernel, &mut user) } == 0 {
        return None;
    }
    let mut memory: Memory = unsafe { zeroed() };
    let ex2_size = size_of::<Memory>() as u32;
    memory.size = ex2_size;
    let counters = (&mut memory as *mut Memory).cast();
    let ex2_available = unsafe { K32GetProcessMemoryInfo(handle.0, counters, ex2_size) } != 0;
    let ex_size = std::mem::offset_of!(Memory, private_working_set) as u32;
    let memory_available = ex2_available || {
        memory.size = ex_size;
        unsafe { K32GetProcessMemoryInfo(handle.0, counters, ex_size) != 0 }
    };
    let cmd_lower = read_command_line_lower(handle.0);
    let cmd_kind = classify_cmd_token(cmd_lower.as_deref());
    drop(cmd_lower);

    Some(Sample {
        created: created.ticks(),
        cpu: kernel.ticks().saturating_add(user.ticks()),
        resident: memory_available.then_some(memory.working_set),
        private_commit: memory_available.then_some(memory.private_commit),
        private_resident: ex2_available.then_some(memory.private_working_set),
        cmd_kind,
    })
}

fn number(value: Option<usize>) -> String {
    value
        .map(|v| v.to_string())
        .unwrap_or_else(|| "-".to_owned())
}

fn report(root: u32, worker: u32) -> Result<(), &'static str> {
    let entries = read_inventory()?;
    let sampler = unsafe { GetCurrentProcessId() };
    if root == worker
        || entries.get(&worker).map(|p| p.ppid) != Some(root)
        || entries.get(&sampler).map(|p| p.ppid) != Some(worker)
    {
        return Err("process_anchor_mismatch");
    }
    let root_sample = sample(root).ok_or("host_process_unavailable")?;
    let worker_sample = sample(worker).ok_or("worker_process_unavailable")?;
    let helper_sample = sample(sampler).ok_or("sampler_process_unavailable")?;
    if root_sample.created > worker_sample.created || worker_sample.created > helper_sample.created
    {
        return Err("process_anchor_mismatch");
    }

    let root_name = entries
        .get(&root)
        .map(|e| e.name.as_str())
        .unwrap_or("electron.exe");

    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for entry in entries.values() {
        children.entry(entry.ppid).or_default().push(entry.pid);
    }

    let root_created = root_sample.created;
    let mut pending = VecDeque::from([(root, 0, root_sample)]);
    let mut collected: Vec<(u32, u32, Sample)> = Vec::new();
    let mut partial = false;

    while let Some((pid, parent, current)) = pending.pop_front() {
        partial |= current.resident.is_none();
        if let Some(pids) = children.get(&pid) {
            for &child_pid in pids {
                if child_pid == root || collected.len() + 1 + pending.len() >= MAX_TREE_ROWS {
                    partial = true;
                    continue;
                }
                if let Some(child) =
                    sample(child_pid).filter(|child| child.created >= current.created)
                {
                    pending.push_back((child_pid, pid, child));
                } else {
                    partial = true;
                }
            }
        }
        collected.push((pid, parent, current));
    }

    // Distinguish the primary shell renderer (lowest renderer-client-id or earliest created)
    // from sandboxed s17-plugin:// / s17-market:// OOP-iframe renderers.
    let primary_renderer_pid = collected
        .iter()
        .filter(|(_, _, s)| s.cmd_kind.starts_with("chromium-renderer"))
        .min_by_key(|(pid, _, s)| {
            let cid = s
                .cmd_kind
                .strip_prefix("chromium-renderer:")
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(u32::MAX);
            (cid, s.created, *pid)
        })
        .map(|(pid, _, _)| *pid);

    let stdout = io::stdout();
    let mut output = io::BufWriter::new(stdout.lock());
    for (pid, parent, current) in &collected {
        let entry = entries.get(pid).ok_or("process_anchor_mismatch")?;
        let base_kind = finalize_kind(
            *pid,
            root,
            worker,
            sampler,
            &entry.name,
            root_name,
            &current.cmd_kind,
        );
        let final_kind = if base_kind == "chromium-renderer" {
            if Some(*pid) == primary_renderer_pid {
                "chromium-renderer-shell"
            } else {
                "chromium-renderer-sandbox"
            }
        } else {
            base_kind
        };
        writeln!(
            output,
            "{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}",
            pid,
            parent,
            current.created,
            current.cpu,
            number(current.resident),
            number(current.private_commit),
            number(current.private_resident),
            entry.name,
            final_kind
        )
        .map_err(|_| "sample_output_unavailable")?;
    }

    if sample(root).map(|current| current.created) != Some(root_created)
        || sample(worker).map(|current| current.created) != Some(worker_sample.created)
    {
        return Err("process_anchor_changed");
    }
    writeln!(
        output,
        "end\t{}\t{}\t{}",
        u8::from(partial),
        collected.len(),
        sampler
    )
    .and_then(|()| output.flush())
    .map_err(|_| "sample_output_unavailable")?;
    Ok(())
}

fn main() {
    let args = std::env::args()
        .skip(1)
        .map(|item| item.parse::<u32>())
        .collect::<Result<Vec<_>, _>>();
    let result = match args.as_deref() {
        Ok([root, worker]) if *root > 0 && *worker > 0 => report(*root, *worker),
        _ => Err("invalid_arguments"),
    };
    if let Err(code) = result {
        let _ = writeln!(io::stderr(), "{code}");
        std::process::exit(2);
    }
}
