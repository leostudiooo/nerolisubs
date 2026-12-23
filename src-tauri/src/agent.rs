// Only short-lived requests and replies cross this private directory.
use std::{fs, io::Read, sync::Mutex};
use tauri::State;
use tempfile::TempDir;

#[derive(Default)]
pub struct Channel(Mutex<Option<TempDir>>);

#[tauri::command]
pub fn connect_agent(channel: State<Channel>, enabled: bool) -> Result<serde_json::Value, String> {
    let mut guard = channel.0.lock().unwrap();
    *guard = None;
    if !enabled {
        return Ok(serde_json::Value::Null);
    }
    let dir = tempfile::Builder::new()
        .prefix("neroli-")
        .rand_bytes(32)
        .tempdir()
        .map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700))
            .map_err(|e| e.to_string())?;
    }
    let info = serde_json::json!({"directory":dir.path(),"command":std::env::current_exe().map_err(|e|e.to_string())?});
    *guard = Some(dir);
    Ok(info)
}

fn valid(key: &str) -> bool {
    key.len() == 32 && key.bytes().all(|c| c.is_ascii_hexdigit())
}

#[tauri::command]
pub fn agent_next(channel: State<Channel>) -> Result<Option<(String, String)>, String> {
    let guard = channel.0.lock().unwrap();
    let Some(dir) = guard.as_ref() else {
        return Ok(None);
    };
    for entry in fs::read_dir(dir.path())
        .map_err(|e| e.to_string())?
        .flatten()
    {
        let name = entry.file_name();
        let Some(key) = name
            .to_str()
            .and_then(|s| s.strip_suffix(".req"))
            .filter(|s| valid(s))
        else {
            continue;
        };
        if !entry.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        let mut data = String::new();
        let ok = fs::File::open(entry.path())
            .and_then(|file| file.take(1048577).read_to_string(&mut data))
            .is_ok();
        if fs::remove_file(entry.path()).is_ok() && ok && data.len() <= 1048576 {
            return Ok(Some((key.into(), data)));
        }
    }
    Ok(None)
}

#[tauri::command]
pub fn agent_reply(channel: State<Channel>, key: String, data: String) -> Result<(), String> {
    if !valid(&key) {
        return Err("Invalid request".into());
    }
    let guard = channel.0.lock().unwrap();
    let dir = guard.as_ref().ok_or("Disconnected")?;
    let tmp = dir.path().join(format!("{key}.tmp"));
    fs::write(&tmp, data)
        .and_then(|_| fs::rename(tmp, dir.path().join(format!("{key}.res"))))
        .map_err(|e| e.to_string())
}
