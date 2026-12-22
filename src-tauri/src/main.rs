use std::{
    env,
    process::{Command, ExitCode},
};

fn run_cli(args: Vec<std::ffi::OsString>) -> std::io::Result<ExitCode> {
    let helper = env::current_exe()?.with_file_name(format!("nerolisubs-cli{}", env::consts::EXE_SUFFIX));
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
        .run(tauri::generate_context!())
        .expect("failed to start gala timing");
    ExitCode::SUCCESS
}
