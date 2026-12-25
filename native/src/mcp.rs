//! GUI-only stdio bridge to a live desktop session.
use crate::R;
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, BufRead, Write},
    path::{Path, PathBuf},
    sync::OnceLock,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;
pub fn metadata() -> &'static Value {
    static DATA: OnceLock<Value> = OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/metadata.json"))).unwrap()
    })
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn request(dir: &Path, name: &str, args: &Value) -> R<Value> {
    let key = Uuid::new_v4().simple().to_string();
    let file = |suffix: &str| dir.join(format!("{key}.{suffix}"));
    let ttl = 30000;
    let end = Instant::now() + Duration::from_millis(ttl);
    let expires = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(err)?
        .as_millis() as u64
        + ttl;
    let body =
        serde_json::to_vec(&json!({"name":name,"args":args,"expires":expires})).map_err(err)?;
    if body.len() > 1048576 {
        return Err("请求超过大小限制".into());
    }
    let mut part = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    part.write_all(&body).map_err(err)?;
    part.persist_noclobber(file("req")).map_err(err)?;
    let result = loop {
        match fs::read(file("res")) {
            Ok(data) => {
                break serde_json::from_slice::<Value>(&data)
                    .map_err(err)
                    .and_then(|v| {
                        if v["error"].is_null() {
                            Ok(v["value"].clone())
                        } else {
                            Err(v["error"].to_string())
                        }
                    })
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound && dir.is_dir() => (),
            Err(e) => break Err(err(e)),
        }
        if Instant::now() >= end {
            break Err("等待桌面响应超时".into());
        }
        std::thread::sleep(Duration::from_millis(40))
    };
    for ext in ["req", "res"] {
        let _ = fs::remove_file(file(ext));
    }
    result
}
struct Service {
    path: PathBuf,
}
impl Service {
    fn tools(&self) -> &'static Value {
        &metadata()["agentTools"]
    }
    fn call(&self, name: &str, args: &Value) -> R<Value> {
        let spec = self
            .tools()
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == name)
            .ok_or("未知 GUI 工具")?;
        crate::file_mcp::validate(args, &spec["inputSchema"])?;
        request(&self.path, name, args)
    }
}
fn tool_result(result: R<Value>) -> Value {
    match result {
        Ok(mut data) => {
            let png = data.as_object_mut().and_then(|o| o.remove("png"));
            let mut content = vec![json!({"type":"text","text":data.to_string()})];
            if let Some(image) = png {
                content.push(json!({"type":"image","mimeType":"image/png","data":image}))
            }
            json!({"structuredContent":data,"content":content})
        }
        Err(e) => json!({"isError":true,"content":[{"type":"text","text":e}]}),
    }
}
pub fn run(args: &[String]) -> R<String> {
    let path = PathBuf::from(args.get(1).ok_or("请指定桌面会话目录")?)
        .canonicalize()
        .map_err(err)?;
    if !path.is_dir() {
        return Err("GUI MCP 仅接受桌面会话目录，请用 mcp-file 处理工程文件".into());
    }
    let service = Service { path };
    if args[0] == "live" {
        if args.len() > 4 {
            return Err("用法见 help live".into());
        }
        return match args.get(2) {
            Some(name) => service
                .call(
                    name,
                    &serde_json::from_str(args.get(3).map(String::as_str).unwrap_or("{}"))
                        .map_err(err)?,
                )
                .map(|v| v.to_string()),
            None => Ok(service.tools().to_string()),
        };
    }
    if args.len() != 2 {
        return Err("用法见 help mcp".into());
    }
    let mut stdout = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let line = line.map_err(err)?;
        let req: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => {
                writeln!(stdout,r#"{{"jsonrpc":"2.0","id":null,"error":{{"code":-32700,"message":"Parse error"}}}}"#).map_err(err)?;
                stdout.flush().map_err(err)?;
                continue;
            }
        };
        let Some(id) = req.get("id") else { continue };
        let mut reply = json!({"jsonrpc":"2.0","id":id});
        let p = &req["params"];
        match req["method"].as_str() {
            Some("initialize") => {
                reply["result"] = json!({"protocolVersion":match p["protocolVersion"].as_str(){Some(v@("2024-11-05"|"2025-03-26"|"2025-06-18"|"2025-11-25"))=>v,_=>"2025-06-18"},"capabilities":{"tools":{}},"serverInfo":{"name":"nerolisubs-gui","version":env!("CARGO_PKG_VERSION")}})
            }
            Some("ping") => reply["result"] = json!({}),
            Some("tools/list") => reply["result"] = json!({"tools":service.tools()}),
            Some("tools/call") => {
                reply["result"] = tool_result(service.call(
                    p["name"].as_str().unwrap_or(""),
                    p.get("arguments").unwrap_or(&json!({})),
                ))
            }
            _ => reply["error"] = json!({"code":-32601,"message":"Method not found"}),
        }
        writeln!(stdout, "{reply}").map_err(err)?;
        stdout.flush().map_err(err)?;
    }
    Ok(String::new())
}
