//! Package-local Windows launcher and short-lived plug-in control process.
#![windows_subsystem = "windows"]

use std::{
    env,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::windows::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::{Component, Path, PathBuf},
    process::{Command, ExitCode, Stdio},
};

const MAX_STATE: usize = 512 * 1024;
const BACKUP_SEMANTICS: u32 = 0x0200_0000;
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const REPARSE_POINT: u32 = 0x400;
const SHARE_READ: u32 = 1;
const SHARE_WRITE: u32 = 2;
const STATE_FILE: &str = "snapshot-v1";
const STORAGE_PTR_FILE: &str = "storage-root.txt";

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetFileInformationByHandle(handle: *mut std::ffi::c_void, info: *mut u32) -> i32;
    fn MoveFileExW(source: *const u16, destination: *const u16, flags: u32) -> i32;
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn hold_path(path: &Path, create: bool) -> io::Result<Vec<File>> {
    let mut parts = path.components();
    match (parts.next(), parts.next()) {
        (Some(Component::Prefix(prefix)), Some(Component::RootDir))
            if matches!(
                prefix.kind(),
                std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_)
            ) => {}
        _ => return Err(invalid("local profile path required")),
    }
    if parts.any(|part| !matches!(part, Component::Normal(_))) {
        return Err(invalid("invalid path component"));
    }
    let mut directories = Vec::new();
    let mut logical = path
        .ancestors()
        .filter(|item| item.parent().is_some())
        .collect::<Vec<_>>();
    logical.reverse();
    for directory in logical {
        if create {
            match fs::create_dir(directory) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error),
            }
        }
        let handle = OpenOptions::new()
            .access_mode(0)
            .share_mode(SHARE_READ | SHARE_WRITE)
            .custom_flags(BACKUP_SEMANTICS | OPEN_REPARSE_POINT)
            .open(directory)?;
        let info = handle.metadata()?;
        if !info.is_dir() || info.file_attributes() & REPARSE_POINT != 0 {
            return Err(invalid("redirected directory"));
        }
        directories.push(handle);
    }
    Ok(directories)
}

fn ordinary_file(file: &File) -> io::Result<()> {
    let metadata = file.metadata()?;
    // BY_HANDLE_FILE_INFORMATION contains thirteen DWORDs, with nNumberOfLinks at index 10.
    let mut information = [0_u32; 13];
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), information.as_mut_ptr()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    if !metadata.is_file()
        || metadata.file_attributes() & REPARSE_POINT != 0
        || information[10] != 1
    {
        return Err(invalid("unexpected file identity"));
    }
    Ok(())
}

fn existing(path: &Path) -> io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .share_mode(SHARE_READ)
        .custom_flags(OPEN_REPARSE_POINT)
        .open(path)?;
    ordinary_file(&file)?;
    Ok(file)
}

fn state(root: &Path) -> io::Result<(u64, Vec<u8>)> {
    match existing(&root.join(STATE_FILE)) {
        Ok(mut file) => {
            let mut header = [0_u8; 8];
            file.read_exact(&mut header)?;
            let mut bytes = Vec::new();
            file.take((MAX_STATE + 1) as u64).read_to_end(&mut bytes)?;
            let revision = u64::from_le_bytes(header);
            if revision == 0 || bytes.is_empty() || bytes.len() > MAX_STATE {
                return Err(invalid("invalid snapshot"));
            }
            Ok((revision, bytes))
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok((0, Vec::new())),
        Err(error) => Err(error),
    }
}

fn publish(root: &Path, revision: u64, body: &[u8]) -> io::Result<()> {
    let temp = root.join(format!("snapshot-{}.part", std::process::id()));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .share_mode(0)
        .open(&temp)?;
    let result = (|| {
        let written = file
            .write_all(&revision.to_le_bytes())
            .and_then(|()| file.write_all(body))
            .and_then(|()| file.sync_all());
        drop(file);
        written?;
        let wide = |path: &Path| {
            path.as_os_str()
                .encode_wide()
                .chain(Some(0))
                .collect::<Vec<_>>()
        };
        let source = wide(&temp);
        let target = wide(&root.join(STATE_FILE));
        // REPLACE_EXISTING | WRITE_THROUGH in the same anchored directory.
        if unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), 1 | 8) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

fn valid_profile(value: &str) -> bool {
    let mut bytes = value.bytes();
    matches!(bytes.next(), Some(b'a'..=b'z' | b'0'..=b'9'))
        && value.len() <= 48
        && bytes.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn resolve_data_root(local_appdata: &Path) -> io::Result<PathBuf> {
    let default_root = local_appdata.join("17OS");
    let pointer = default_root.join(STORAGE_PTR_FILE);
    match existing(&pointer) {
        Ok(mut file) => {
            let mut raw = Vec::new();
            file.take(1025).read_to_end(&mut raw)?;
            if raw.len() > 1024 {
                return Err(invalid("storage root pointer exceeds budget"));
            }
            let text = std::str::from_utf8(&raw).map_err(|_| invalid("invalid storage root utf8"))?;
            let trimmed = text.trim_matches(|c: char| c == '\u{feff}' || c.is_ascii_whitespace());
            if trimmed.is_empty() {
                return Ok(default_root);
            }
            Ok(PathBuf::from(trimmed))
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(default_root),
        Err(error) => Err(error),
    }
}

fn control(action: &str, profile: &str, expected: Option<&str>) -> io::Result<()> {
    if !valid_profile(profile) {
        return Err(invalid("invalid plug-in control profile"));
    }
    let local =
        env::var_os("LOCALAPPDATA").ok_or_else(|| invalid("missing Windows user directory"))?;
    let data_root = resolve_data_root(Path::new(&local))?;
    let root = data_root
        .join("plugin-control")
        .join(profile);
    let _directory_handles = hold_path(&root, true)?;
    let lock_path = root.join("control.lock");
    let mut lock_attempt = 0_u32;
    let lease = loop {
        match OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .share_mode(0)
            .custom_flags(OPEN_REPARSE_POINT)
            .open(&lock_path)
        {
            Ok(file) => break file,
            // ERROR_SHARING_VIOLATION (32) / ERROR_LOCK_VIOLATION (33): wait bounded backoff up to ~2.4s
            Err(error)
                if matches!(error.raw_os_error(), Some(32 | 33)) && lock_attempt < 64 =>
            {
                let delay_ms = match lock_attempt {
                    0..=3 => 4,
                    4..=11 => 12,
                    12..=27 => 25,
                    _ => 45,
                };
                lock_attempt += 1;
                std::thread::sleep(std::time::Duration::from_millis(delay_ms));
            }
            Err(error) => return Err(error),
        }
    };
    ordinary_file(&lease)?;
    let (current, body) = state(&root)?;
    let mut output = io::stdout().lock();
    match (action, expected) {
        ("read", None) => {
            output.write_all(&current.to_le_bytes())?;
            output.write_all(&body)?;
        }
        ("write", Some(expected)) if expected.parse::<u64>() == Ok(current) => {
            let mut next = Vec::new();
            io::stdin()
                .take((MAX_STATE + 1) as u64)
                .read_to_end(&mut next)?;
            if next.is_empty() || next.len() > MAX_STATE {
                return Err(invalid("plug-in snapshot exceeds its byte budget"));
            }
            let revision = current
                .checked_add(1)
                .ok_or_else(|| invalid("snapshot revision exhausted"))?;
            publish(&root, revision, &next)?;
            output.write_all(&revision.to_le_bytes())?;
        }
        _ => return Err(invalid("invalid request or stale plug-in snapshot")),
    }
    output.flush()
}

fn launch(args: &[String]) -> io::Result<ExitCode> {
    if args
        .iter()
        .any(|arg| !matches!(arg.as_str(), "--hidden" | "--show-inactive" | "--probe"))
    {
        return Err(invalid("unsupported launcher argument"));
    }
    let executable = env::current_exe()?;
    let root = executable
        .parent()
        .ok_or_else(|| invalid("missing package parent"))?;
    let runtime = root.join("runtime");
    let _directories = hold_path(&runtime, false)?;
    let exe = runtime.join("17OSRuntime.exe");
    let _binary = existing(&exe)?;
    let mut command = Command::new(&exe);
    command
        .current_dir(&runtime)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit());
    for (name, _) in env::vars_os() {
        let key = name.to_string_lossy().to_ascii_uppercase();
        if key.starts_with("ELECTRON_") || key.starts_with("NODE_") || key == "CHROME_DEVEL_SANDBOX"
        {
            command.env_remove(name);
        }
    }
    if args.is_empty() {
        command.spawn()?;
        return Ok(ExitCode::SUCCESS);
    }
    Ok(if command.status()?.success() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    })
}

fn main() -> ExitCode {
    let args = env::args().skip(1).collect::<Vec<_>>();
    let result = match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["--plugin-control-v1", action, profile] => {
            control(action, profile, None).map(|()| ExitCode::SUCCESS)
        }
        ["--plugin-control-v1", action, profile, expected] => {
            control(action, profile, Some(expected)).map(|()| ExitCode::SUCCESS)
        }
        _ => launch(&args),
    };
    result.unwrap_or_else(|error| {
        let _ = writeln!(io::stderr(), "17 OS: {error}");
        ExitCode::FAILURE
    })
}
