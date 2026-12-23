mod project;
mod agent;
mod render;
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

#[tauri::command]
fn desktop_info(app: tauri::AppHandle) -> serde_json::Value {
    serde_json::json!({"version":app.package_info().version.to_string(),"os":env::consts::OS,"arch":env::consts::ARCH})
}
#[tauri::command]
fn open_github(path: String) -> Result<(), String> {
    if !path.is_empty()
        && (!(path.starts_with("/releases/download/") || path.starts_with("/releases/tag/"))
            || path.contains("..")
            || !path
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"/-_.".contains(&c)))
    {
        return Err("Invalid release path".into());
    }
    let url = format!("https://github.com/leostudiooo/nerolisubs{path}");
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("open");
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("rundll32.exe");
        c.arg("url.dll,FileProtocolHandler");
        c
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut cmd = Command::new("xdg-open");
    cmd.arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}
fn main() -> ExitCode {
    let mut args: Vec<_> = env::args_os().skip(1).collect();
    if let Some(first) = args.first() {
        let arg = first.to_string_lossy();
        if !arg.starts_with("-psn_") && arg != "-NSDocumentRevisionsDebugMode" {
            if arg == "--headless" {
                args.remove(0);
            }
            if args.first().is_some_and(|x| x == "--version") {
                let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
                println!("nerolisubs {}", context.package_info().version);
                return ExitCode::SUCCESS;
            }
            if args.first().is_some_and(|x| {
                ["render", "preview", "qc", "fix"]
                    .iter()
                    .any(|name| x == *name)
            }) && !args.iter().any(|x| x == "--help")
            {
                return match render::plan(&args) {
                    Ok(job) => launch(Some(job)),
                    Err(error) => {
                        eprintln!("{error}");
                        ExitCode::FAILURE
                    }
                };
            }
            return run_cli(args).unwrap_or_else(|error| {
                eprintln!("无法启动命令行工具 {error}");
                ExitCode::FAILURE
            });
        }
    }
    launch(None)
}

fn launch(job: Option<render::Job>) -> ExitCode {
    let mut context = tauri::generate_context!();
    let mut builder = tauri::Builder::default().manage(project::Document::default()).manage(agent::Channel::default());
    if let Some(job) = job {
        context.config_mut().app.windows[0].create = false;
        builder = builder.manage(job).setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
            tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .visible(false)
                .focused(false)
                .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
                .initialization_script("window.__NEROLI_RENDER__=true")
                .build()?;
            Ok(())
        });
    }
    builder
        .invoke_handler(tauri::generate_handler![
            project::open_project,
            project::accept_project,
            project::save_project,
            font_cache,
            desktop_info,
            agent::connect_agent,
            agent::agent_next,
            agent::agent_reply,
            open_github,
            render::render_plan,
            render::render_audio,
            render::render_save,
            render::report,
            render::preview_warning,
            render::render_error
        ])
        .run(context)
        .expect("failed to start gala timing");
    ExitCode::SUCCESS
}
