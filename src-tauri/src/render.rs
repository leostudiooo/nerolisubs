use serde_json::Value;
use std::{env, fs, io::Write, path::PathBuf, process::Command};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, State,
};

pub struct Job {
    plan: Value,
    audio: PathBuf,
    out: PathBuf,
}

pub fn plan(args: &[std::ffi::OsString]) -> Result<Job, Box<dyn std::error::Error>> {
    let helper =
        env::current_exe()?.with_file_name(format!("nerolisubs-cli{}", env::consts::EXE_SUFFIX));
    let result = Command::new(helper)
        .args(args)
        .env("NEROLI_RENDER_PLAN", "1")
        .output()?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr)
            .trim()
            .to_string()
            .into());
    }
    let mut plan: Value = serde_json::from_slice(&result.stdout)?;
    let audio = PathBuf::from(plan["audio"].as_str().unwrap_or_default());
    if plan["action"].is_null() {
        plan["action"] = Value::from("render");
    }
    let out = PathBuf::from(plan["out"].as_str().ok_or("缺少输出路径")?);
    if plan["action"] == "render" && !plan["meta"]["audioBase64"].is_string() && !audio.is_file() {
        return Err(format!("找不到音频 {}", audio.display()).into());
    }
    if plan["action"] != "qc" && out.exists() {
        return Err(format!("输出已存在 {}", out.display()).into());
    }
    Ok(Job { plan, audio, out })
}

#[tauri::command]
pub fn render_plan(job: State<'_, Job>) -> Value {
    job.plan.clone()
}

#[tauri::command]
pub fn render_audio(job: State<'_, Job>) -> Result<Response, String> {
    fs::read(&job.audio)
        .map(Response::new)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn render_save(
    app: AppHandle,
    job: State<'_, Job>,
    request: Request<'_>,
) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("未收到 MP4 数据".into());
    };
    if job.plan["action"] == "render" && bytes.get(4..8) != Some(b"ftyp") {
        return Err("MP4 文件头无效".into());
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&job.out)
        .map_err(|e| e.to_string())?;
    if let Err(e) = file.write_all(bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&job.out);
        return Err(e.to_string());
    }
    println!(
        "{}",
        serde_json::json!({"output":job.out,"layout":job.plan["meta"]["layout"]})
    );
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub fn render_error(app: AppHandle, _job: State<'_, Job>, message: String) {
    eprintln!("处理失败 · {message}");
    app.exit(1)
}

#[tauri::command]
pub fn report(app: AppHandle, job: State<'_, Job>, value: Value) -> Result<(), String> {
    if job.plan["action"] != "qc" {
        return Err("无效任务".into());
    }
    println!("{}", value);
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub fn preview_warning(over: bool) {
    if over {
        eprintln!("超出上半屏安全区");
    }
}
