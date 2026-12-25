//! Parse the public CLI flags once. File tools and desktop jobs use the same Rust adapters.
use crate::{convert, project, R};
use serde_json::json;
pub fn run(args: &[String]) -> R<String> {
    let cmd = args[0].as_str();
    let mut v = json!({});
    let mut rest = args[1..].iter();
    let mut paths = Vec::new();
    while let Some(arg) = rest.next() {
        if arg == "--" {
            paths.extend(rest.map(String::as_str));
            break;
        }
        if let Some(flag) = arg.strip_prefix("--") {
            let (key, inline) = flag
                .split_once('=')
                .map_or((flag, None), |(k, s)| (k, Some(s)));
            match key {
                "accept-risk" | "json" if inline.is_none() => v[key] = json!(true),
                "source" | "target" | "mode" | "limit" | "layout" | "duration" | "audio"
                | "output" | "at" | "asset" | "patch" | "ops" | "shift" | "group" | "split"
                | "background" | "mask" | "draft" => {
                    let value = inline
                        .or_else(|| {
                            rest.next()
                                .map(String::as_str)
                                .filter(|s| !s.starts_with("--"))
                        })
                        .ok_or_else(|| format!("--{key} 缺少参数"))?;
                    v[key] = json!(value);
                }
                _ => return Err(format!("未知参数 {arg}")),
            }
        } else {
            paths.push(arg.as_str());
        }
    }
    let usage = || format!("用法见 nerolisubs help {cmd}");
    let file = *paths.first().ok_or_else(usage)?;
    let out = paths.get(1).copied();
    if paths.len() > 2 || matches!(cmd, "init" | "inspect" | "qc" | "check") != out.is_none() {
        return Err(usage());
    }
    match cmd {
        "check" | "convert" | "render" => convert::run(cmd, file, out, &v),
        "init" | "pack" | "inspect" | "extract" | "edit" | "qc" | "fix" | "preview" => {
            project::run(cmd, file, out, &v)
        }
        _ => Err(usage()),
    }
}
