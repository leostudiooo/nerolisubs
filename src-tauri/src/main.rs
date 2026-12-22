use std::{
    env,
    process::{Command, ExitCode},
};

fn run_cli(args: Vec<std::ffi::OsString>) -> std::io::Result<ExitCode> {
    let helper =
        env::current_exe()?.with_file_name(format!("nerolisubs-cli{}", env::consts::EXE_SUFFIX));
    let mut command = Command::new(helper);
    command.args(args);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        Err(command.exec())
    }
    #[cfg(not(unix))]
    {
        let status = command.status()?;
        Ok(ExitCode::from(status.code().unwrap_or(1) as u8))
    }
}

use tauri::Manager;

#[tauri::command]
fn font_cache(
    app: tauri::AppHandle,
    key: String,
    bytes: Option<Vec<u8>>,
) -> Result<tauri::ipc::Response, String> {
    if key.len() != 64 || !key.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid font key".into());
    }
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("fonts");
    let path = dir.join(format!("{key}.woff2"));
    if let Some(data) = bytes {
        if data.len() > 4_194_304 || !data.starts_with(b"wOF2") {
            return Err("Invalid WOFF2".into());
        }
        std::fs::create_dir_all(dir)
            .and_then(|_| std::fs::write(path, data))
            .map_err(|e| e.to_string())?;
        return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
    }
    Ok(tauri::ipc::Response::new(
        std::fs::read(path).unwrap_or_default(),
    ))
}

fn main() -> ExitCode {
    let mut args: Vec<_> = env::args_os().skip(1).collect();
    if let Some(first) = args.first() {
        let arg = first.to_string_lossy();
        if !arg.starts_with("-psn_") && arg != "-NSDocumentRevisionsDebugMode" {
            if arg == "--headless" {
                args.remove(0);
            }
            return run_cli(args).unwrap_or_else(|error| {
                eprintln!("无法启动命令行工具 {error}");
                ExitCode::FAILURE
            });
        }
    }
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![font_cache])
        .run(tauri::generate_context!())
        .expect("failed to start gala timing");
    ExitCode::SUCCESS
}
