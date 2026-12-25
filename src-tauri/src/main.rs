mod agent;
mod project;
#[cfg(target_os = "macos")]
mod quit;
mod render;
use std::{
    env,
    path::PathBuf,
    process::{Command, ExitCode},
};

use tauri::{Emitter, Manager};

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
fn project_arg(arg: &std::ffi::OsStr) -> Option<PathBuf> {
    let path = PathBuf::from(arg);
    (project::accepts(&path) && path.is_file()).then_some(path)
}

fn tauri_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

fn main() -> ExitCode {
    let mut args: Vec<_> = env::args_os().skip(1).collect();
    // The hidden WebView job runner asks this same executable to build a
    // render plan. Keep that internal CLI path out of Tauri startup.
    if env::var_os("NEROLI_RENDER_PLAN").is_some() {
        return run_cli(args);
    }
    while let Some(first) = args.first() {
        let arg = first.to_string_lossy();
        if arg.starts_with("-psn_") {
            args.remove(0);
            continue;
        }
        if arg == "-NSDocumentRevisionsDebugMode" {
            args.remove(0);
            if args.first().is_some_and(|x| x == "YES" || x == "NO") {
                args.remove(0);
            }
            continue;
        }
        if let Some(path) = project_arg(first) {
            return launch(None, Some(path));
        }
        break;
    }
    if let Some(first) = args.first() {
        let arg = first.to_string_lossy();
        if arg == "--headless" {
            args.remove(0);
        }
        if args.first().is_some_and(|x| x == "--version") {
            println!("nerolisubs {}", tauri_context().package_info().version);
            return ExitCode::SUCCESS;
        }
        if args.first().is_some_and(|x| {
            ["render", "preview", "qc", "fix"]
                .iter()
                .any(|name| x == *name)
        }) && !args.iter().any(|x| x == "--help")
        {
            return match render::plan(&args) {
                Ok(job) => launch(Some(job), None),
                Err(error) => {
                    eprintln!("{error}");
                    ExitCode::FAILURE
                }
            };
        }
        return run_cli(args);
    }
    launch(None, None)
}

fn run_cli(args: Vec<std::ffi::OsString>) -> ExitCode {
    let args = match args
        .into_iter()
        .map(|arg| arg.into_string())
        .collect::<Result<Vec<_>, _>>()
    {
        Ok(args) => args,
        Err(_) => {
            eprintln!("命令参数包含无法识别的字符");
            return ExitCode::FAILURE;
        }
    };
    match nerolisubs_core::cli::execute(&args) {
        Ok(output) => {
            if !output.is_empty() {
                println!("{output}");
            }
            ExitCode::SUCCESS
        }
        Err(message) => {
            nerolisubs_core::cli::report_error(&args, &message);
            ExitCode::FAILURE
        }
    }
}

#[tauri::command]
fn confirm_exit(app: tauri::AppHandle) {
    app.exit(0);
}

fn launch(job: Option<render::Job>, external: Option<PathBuf>) -> ExitCode {
    let interactive = job.is_none();
    let mut context = tauri_context();
    let mut builder = tauri::Builder::default()
        .manage(project::Document::with_external(external))
        .manage(agent::Channel::default());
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
            confirm_exit,
            project::open_project,
            project::external_project,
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
        .build(context)
        .expect("failed to build gala timing")
        .run(move |app_handle, event| {
            // Programmatic exits carry a code. Only intercept user requests.
            if interactive {
                match &event {
                    #[cfg(target_os = "macos")]
                    tauri::RunEvent::Ready => quit::install(app_handle),
                    tauri::RunEvent::WindowEvent {
                        event: tauri::WindowEvent::CloseRequested { api, .. },
                        ..
                    } => {
                        api.prevent_close();
                        let _ = app_handle.emit("neroli-request-close", ());
                    }
                    tauri::RunEvent::ExitRequested {
                        api, code: None, ..
                    } => {
                        api.prevent_exit();
                        let _ = app_handle.emit("neroli-request-close", ());
                    }
                    _ => {}
                }
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                let doc = app_handle.state::<project::Document>();
                let mut opened = false;
                for url in urls {
                    if let Ok(path) = url.to_file_path() {
                        if project::accepts(&path) {
                            doc.queue_external(path);
                            opened = true;
                        }
                    }
                }
                if opened {
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                    let _ = app_handle.emit("neroli-open-project", ());
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app_handle, event);
        });
    ExitCode::SUCCESS
}
