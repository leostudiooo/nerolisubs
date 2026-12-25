use crate::{archive, edit, formats, R};
use serde_json::{json, Value};
use std::{fs, io::Write, path::Path};

fn ext(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}
fn millis(v: &Value, key: &str, default: f64) -> R<i64> {
    let n = match v[key].as_str() {
        Some(s) => s.parse::<f64>().map_err(|_| "请检查时长参数")?,
        None => default,
    };
    let ms = (n * 1000.).round();
    if !(0.0..=9007199254740991.).contains(&ms) {
        return Err("请检查时长参数".into());
    }
    Ok(ms as i64)
}
pub fn run(cmd: &str, file: &str, out: Option<&str>, v: &Value) -> R<String> {
    let input = Path::new(file);
    let output = Path::new(out.unwrap_or_default());
    let kind = ext(input);
    let dest = ext(output);
    if !matches!(
        kind.as_str(),
        "nsubs" | "json" | "srt" | "vtt" | "lrc" | "ass" | "ssa"
    ) || (cmd == "render" && dest != "mp4")
        || (cmd == "convert" && !matches!(dest.as_str(), "json" | "nsubs" | "srt" | "vtt" | "lrc"))
    {
        return Err("用法见 --help".into());
    }
    let duration = millis(v, "duration", 0.)?;
    let limit = millis(v, "limit", 5.)?;
    let mode = v["mode"].as_str().unwrap_or("auto");
    if !(100..=60000).contains(&limit) || !matches!(mode, "auto" | "zh" | "en" | "zh-en" | "en-zh")
    {
        return Err("请检查时长和语言参数".into());
    }
    let text = if kind == "nsubs" {
        archive::unpack(&fs::read(input).map_err(err)?)?.to_string()
    } else {
        fs::read_to_string(input).map_err(err)?
    };
    let mut state = formats::parse_with_options(
        &text,
        if kind == "nsubs" { "json" } else { &kind },
        mode,
        limit,
        duration,
    )?;
    let mut meta = state["meta"].take();
    let cues = &state["cues"];
    for (key, field, default, allowed) in [
        (
            "layout",
            "layout",
            "portrait",
            &["portrait", "led", "landscape"][..],
        ),
        (
            "source",
            "sourceVariant",
            "auto",
            &["auto", "sc", "tc", "hc", "hk", "jp", "kr"][..],
        ),
        ("target", "fontVariant", "sc", &["sc", "tc", "hc", "hk"][..]),
    ] {
        let value = v[key]
            .as_str()
            .or_else(|| meta[field].as_str())
            .unwrap_or(default);
        if !allowed.contains(&value) {
            return Err(format!("无效参数 {field}"));
        }
        meta[field] = json!(value);
    }
    let report = edit::validate(
        cues,
        duration,
        cmd == "convert" && matches!(dest.as_str(), "nsubs" | "json"),
    )?;
    if cmd == "check" {
        return Ok(report.to_string());
    }
    let title = meta["title"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            input
                .file_stem()
                .unwrap_or_default()
                .to_str()
                .unwrap_or_default()
        })
        .to_owned();
    let audio = v["audio"].as_str();
    if audio.is_some() {
        let m = meta.as_object_mut().unwrap();
        m.remove("audioBase64");
        m.remove("quality");
    }
    if cmd == "render" {
        if std::env::var("NEROLI_RENDER_PLAN")
            .unwrap_or_default()
            .is_empty()
        {
            return Err("请通过 NeroliSubs 桌面版主程序运行 render".into());
        }
        let audio = audio.map(std::path::PathBuf::from).unwrap_or_else(|| {
            input
                .parent()
                .unwrap_or(Path::new(""))
                .join(meta["audio"].as_str().unwrap_or(&format!("{title}.wav")))
        });
        return Ok(json!({"audio":std::path::absolute(audio).map_err(err)?,"out":std::path::absolute(output).map_err(err)?,"cues":cues,"meta":meta}).to_string());
    }
    meta["title"] = json!(title);
    meta["audio"] = json!(audio
        .or_else(|| meta["audio"].as_str())
        .unwrap_or(&format!("./{title}.wav")));
    meta["output"] = json!(v["output"]
        .as_str()
        .or_else(|| meta["output"].as_str())
        .unwrap_or(&format!("./output/{title}.mp4")));
    let packed = dest == "nsubs";
    let text = formats::serialize(cues, if packed { "json" } else { &dest }, &meta, duration)?;
    let bytes = if packed {
        let media = audio.map(fs::read).transpose().map_err(err)?;
        archive::pack_with_media(
            &serde_json::from_str(&text).map_err(err)?,
            media.as_deref(),
            None,
        )?
    } else {
        text.into_bytes()
    };
    let mut temp =
        tempfile::NamedTempFile::new_in(output.parent().unwrap_or(Path::new("."))).map_err(err)?;
    temp.write_all(&bytes).map_err(err)?;
    temp.persist_noclobber(output).map_err(err)?;
    Ok(String::new())
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
