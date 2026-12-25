use nerolisubs_cli::{commands, file_mcp, mcp, R};
use serde_json::{json, Value};
fn execute(args: &[String]) -> R<String> {
    let command = args.first().map(String::as_str).unwrap_or("help");
    if command == "--version" {
        return Ok(format!("nerolisubs {}", env!("CARGO_PKG_VERSION")));
    }
    if command == "help"
        || args.iter().any(|s| s == "--help")
        || command == "schema"
        || command == "example"
    {
        let info = mcp::metadata();
        let mut docs = info["docs"].clone();
        let as_json = args.iter().any(|s| s == "--json");
        let topic = args
            .iter()
            .find(|s| !s.starts_with('-') && *s != "help")
            .map(String::as_str)
            .unwrap_or("");
        let item = if matches!(command, "schema" | "example") && !args.iter().any(|s| s == "--help")
        {
            if args.iter().skip(1).any(|s| s != "--json") {
                return Err("请用 > 重定向输出".into());
            }
            &docs[command]
        } else {
            let text = info["text"][topic]
                .as_str()
                .ok_or_else(|| format!("未知命令 {topic}，请运行 nerolisubs --help"))?;
            if !as_json {
                return Ok(text.into());
            }
            if !topic.is_empty() {
                docs["commands"] = json!({(topic):docs["commands"][topic]})
            }
            &docs
        };
        return serde_json::to_string_pretty(item).map_err(|e| e.to_string());
    }
    if command == "mcp-file" {
        return file_mcp::run(args);
    }
    if matches!(command, "mcp" | "mcp-gui" | "live") {
        return mcp::run(args);
    }
    commands::run(args)
}
fn main() {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    match execute(&args) {
        Ok(s) => {
            if !s.is_empty() {
                println!("{s}")
            }
        }
        Err(message) => {
            if args.iter().any(|s| s == "--json") {
                let error: Value = json!({"error":message,"help":"nerolisubs help --json"});
                eprintln!("{error}")
            } else {
                eprintln!("{message}")
            }
            std::process::exit(1)
        }
    }
}
