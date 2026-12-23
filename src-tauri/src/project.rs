use std::{
    ffi::OsStr,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    State,
};
#[derive(Default)]
pub struct Document {
    current: Mutex<Option<PathBuf>>,
    pending: Mutex<Option<PathBuf>>,
    external: Mutex<Option<PathBuf>>,
}
impl Document {
    pub fn with_external(path: Option<PathBuf>) -> Self {
        let doc = Self::default();
        if let Some(path) = path {
            doc.queue_external(path);
        }
        doc
    }
    pub fn queue_external(&self, path: PathBuf) {
        if accepts(&path) {
            *self.external.lock().unwrap() = Some(path);
        }
    }
}
pub fn accepts(path: &Path) -> bool {
    path.extension()
        .and_then(OsStr::to_str)
        .is_some_and(|ext| ext.eq_ignore_ascii_case("nsubs") || ext.eq_ignore_ascii_case("json"))
}
fn dialog() -> rfd::AsyncFileDialog {
    rfd::AsyncFileDialog::new().add_filter("NeroliSubs", &["nsubs"])
}
fn load(doc: &Document, path: PathBuf) -> Result<Vec<u8>, String> {
    if !accepts(&path) {
        return Err("需要 .nsubs 或 JSON 工程".into());
    }
    let data = std::fs::read(&path).map_err(|e| e.to_string())?;
    if data.is_empty() {
        return Err("工程为空".into());
    }
    *doc.pending.lock().unwrap() = Some(path);
    Ok(data)
}
#[tauri::command]
pub async fn open_project(doc: State<'_, Document>) -> Result<Response, String> {
    let Some(handle) = dialog().add_filter("JSON", &["json"]).pick_file().await else {
        return Ok(Response::new(Vec::<u8>::new()));
    };
    load(&doc, handle.path().to_owned()).map(Response::new)
}
#[tauri::command]
pub fn external_project(doc: State<'_, Document>) -> Result<Response, String> {
    let Some(path) = doc.external.lock().unwrap().take() else {
        return Ok(Response::new(Vec::<u8>::new()));
    };
    load(&doc, path).map(Response::new)
}
#[tauri::command]
pub fn accept_project(doc: State<'_, Document>) -> Result<(), String> {
    let path = doc.pending.lock().unwrap().take().ok_or("未选择工程")?;
    *doc.current.lock().unwrap() = Some(path);
    Ok(())
}
#[tauri::command]
pub async fn save_project(doc: State<'_, Document>, request: Request<'_>) -> Result<bool, String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("工程数据无效".into());
    };
    let as_new = request.headers().get("x-save-as").is_none_or(|v| v != "0");
    let current = doc.current.lock().unwrap().clone();
    let path = match current.filter(|p| {
        !as_new
            && p.extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("nsubs"))
    }) {
        Some(path) => path,
        None => {
            let Some(handle) = dialog().set_file_name("NeroliSubs.nsubs").save_file().await else {
                return Ok(false);
            };
            handle.path().to_owned()
        }
    };
    if !path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("nsubs"))
    {
        return Err("请选择 .nsubs 工程文件".into());
    }
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().ok_or("路径无效")?)
        .map_err(|e| e.to_string())?;
    tmp.write_all(data)
        .and_then(|_| tmp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    tmp.persist(&path).map_err(|e| e.to_string())?;
    *doc.current.lock().unwrap() = Some(path);
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::accepts;
    use std::path::Path;
    #[test]
    fn recognizes_project_extensions_case_insensitively() {
        assert!(accepts(Path::new("show.nsubs")));
        assert!(accepts(Path::new("show.NSUBS")));
        assert!(accepts(Path::new("show.json")));
        assert!(!accepts(Path::new("show.srt")));
    }
    #[test]
    fn queues_and_loads_external_project() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("show.nsubs");
        std::fs::write(&path, b"project").unwrap();
        let doc = super::Document::with_external(Some(path.clone()));
        let queued = doc.external.lock().unwrap().take().unwrap();
        assert_eq!(super::load(&doc, queued).unwrap(), b"project");
        assert_eq!(doc.pending.lock().unwrap().as_deref(), Some(path.as_path()));
    }
}
