use std::{io::Write, path::PathBuf, sync::Mutex};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    State,
};
#[derive(Default)]
pub struct Document {
    current: Mutex<Option<PathBuf>>,
    pending: Mutex<Option<PathBuf>>,
}
fn dialog() -> rfd::AsyncFileDialog {
    rfd::AsyncFileDialog::new().add_filter("NeroliSubs", &["nsubs"])
}
#[tauri::command]
pub async fn open_project(doc: State<'_, Document>) -> Result<Response, String> {
    let Some(handle) = dialog().add_filter("JSON", &["json"]).pick_file().await else {
        return Ok(Response::new(Vec::<u8>::new()));
    };
    let path = handle.path();
    let data = std::fs::read(path).map_err(|e| e.to_string())?;
    if data.is_empty() {
        return Err("工程为空".into());
    }
    *doc.pending.lock().unwrap() = Some(path.to_owned());
    Ok(Response::new(data))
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
