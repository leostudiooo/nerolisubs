// GUI MCP transport: only short-lived requests and replies cross this private
// directory. The GUI Session remains the sole owner of document and history
// state; this bridge never reads or writes project files.
use std::{fs, io::Read, path::Path, sync::Mutex};
use tauri::State;
use tempfile::TempDir;

pub const GUI_MCP_SERVER_NAME: &str = "nerolisubs-gui";
pub const GUI_MCP_TOOLS: [&str; 7] = [
    "gui_read_project",
    "gui_read_cues",
    "gui_read_draft",
    "gui_read_quality",
    "gui_plan_operations",
    "gui_apply_operations",
    "gui_read_frame",
];

#[derive(Default)]
pub struct Channel(Mutex<Option<TempDir>>);

fn gui_mcp_info(command: &Path, directory: &Path) -> serde_json::Value {
    let command = command.to_string_lossy().into_owned();
    let directory = directory.to_string_lossy().into_owned();
    serde_json::json!({
        "mode": "gui",
        "protocol": "mcp",
        "server": GUI_MCP_SERVER_NAME,
        "command": command,
        "directory": directory,
        "tools": GUI_MCP_TOOLS,
        "mcp": {
            "name": GUI_MCP_SERVER_NAME,
            "command": command,
            "args": ["mcp-gui", directory],
        },
    })
}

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
    let command = std::env::current_exe().map_err(|e| e.to_string())?;
    let info = gui_mcp_info(&command, dir.path());
    *guard = Some(dir);
    Ok(info)
}

fn valid(key: &str) -> bool {
    key.len() == 32 && key.bytes().all(|c| c.is_ascii_hexdigit())
}

fn next_request(dir: &Path) -> Result<Option<(String, String)>, String> {
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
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

fn write_reply(dir: &Path, key: &str, data: &str) -> Result<(), String> {
    if !valid(key) {
        return Err("Invalid request".into());
    }
    let tmp = dir.join(format!("{key}.tmp"));
    fs::write(&tmp, data)
        .and_then(|_| fs::rename(tmp, dir.join(format!("{key}.res"))))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn agent_next(channel: State<Channel>) -> Result<Option<(String, String)>, String> {
    let guard = channel.0.lock().unwrap();
    let Some(dir) = guard.as_ref() else {
        return Ok(None);
    };
    next_request(dir.path())
}

#[tauri::command]
pub fn agent_reply(channel: State<Channel>, key: String, data: String) -> Result<(), String> {
    let guard = channel.0.lock().unwrap();
    let dir = guard.as_ref().ok_or("Disconnected")?;
    write_reply(dir.path(), &key, &data)
}

#[cfg(test)]
mod tests {
    use super::{
        gui_mcp_info, next_request, valid, write_reply, GUI_MCP_SERVER_NAME, GUI_MCP_TOOLS,
    };
    use std::path::Path;

    #[test]
    fn gui_mcp_info_declares_gui_contract() {
        let info = gui_mcp_info(
            Path::new("/tmp/nerolisubs"),
            Path::new("/tmp/neroli-session"),
        );
        assert_eq!(info["mode"], "gui");
        assert_eq!(info["protocol"], "mcp");
        assert_eq!(info["server"], GUI_MCP_SERVER_NAME);
        let tools = info["tools"].as_array().unwrap();
        assert_eq!(tools.len(), GUI_MCP_TOOLS.len());
        assert!(tools
            .iter()
            .all(|name| name.as_str().unwrap().starts_with("gui_")));
        assert!(tools.iter().any(|name| name == "gui_apply_operations"));
        assert_eq!(info["mcp"]["name"], GUI_MCP_SERVER_NAME);
        assert_eq!(info["mcp"]["args"][0], "mcp-gui");
        assert_eq!(info["mcp"]["args"][1], "/tmp/neroli-session");
    }

    #[test]
    fn bridge_removes_requests_and_writes_replies_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let key = "a".repeat(32);
        let request = dir.path().join(format!("{key}.req"));
        std::fs::write(&request, r#"{"name":"gui_read_project","args":{}}"#).unwrap();
        let (found, data) = next_request(dir.path()).unwrap().unwrap();
        assert_eq!(found, key);
        assert!(data.contains("gui_read_project"));
        assert!(!request.exists());
        write_reply(dir.path(), &key, r#"{"value":{"revision":0}}"#).unwrap();
        let response = dir.path().join(format!("{key}.res"));
        assert_eq!(
            std::fs::read_to_string(&response).unwrap(),
            r#"{"value":{"revision":0}}"#
        );
        assert!(!dir.path().join(format!("{key}.tmp")).exists());
        assert!(write_reply(dir.path(), "not-a-key", "{}").is_err());
        assert!(valid(&key));
    }
}
