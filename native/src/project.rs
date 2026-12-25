//! Native implementation of the project-file commands from `cli/project.mjs`.
//!
//! All file operations go through the shared format, archive and edit cores.
//! Writes are atomic and never replace an existing file.

use crate::{archive, edit, formats, R};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Map, Number, Value};
use std::fs;
use std::io::Write;
use std::path::Path;

const MODES: [&str; 5] = ["auto", "zh", "en", "en-zh", "zh-en"];
const LAYOUTS: [&str; 3] = ["portrait", "landscape", "led"];
const SOURCE_VARIANTS: [&str; 7] = ["auto", "jp", "kr", "sc", "tc", "hc", "hk"];
const FONT_VARIANTS: [&str; 4] = ["sc", "tc", "hc", "hk"];
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

fn is_separator(byte: u8) -> bool {
    if byte == b'/' {
        return true;
    }
    #[cfg(windows)]
    {
        return byte == b'\\';
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Node `path.extname` including the leading dot.
fn extname(path: &str) -> String {
    let bytes = path.as_bytes();
    let mut start_dot: isize = -1;
    let mut start_part: usize = 0;
    let mut end: isize = -1;
    let mut matched_slash = true;
    let mut pre_dot_state: i32 = 0;

    for index in (0..bytes.len()).rev() {
        let byte = bytes[index];
        if is_separator(byte) {
            if !matched_slash {
                start_part = index + 1;
                break;
            }
            continue;
        }
        if end == -1 {
            matched_slash = false;
            end = (index + 1) as isize;
        }
        if byte == b'.' {
            if start_dot == -1 {
                start_dot = index as isize;
            } else if pre_dot_state != 1 {
                pre_dot_state = 1;
            }
        } else if start_dot != -1 {
            pre_dot_state = -1;
        }
    }

    if start_dot == -1
        || end == -1
        || pre_dot_state == 0
        || (pre_dot_state == 1 && start_dot == end - 1 && start_dot == start_part as isize + 1)
    {
        String::new()
    } else {
        path[start_dot as usize..end as usize].to_string()
    }
}

/// Lowercase extension without the dot, matching `ext()` in the JS CLI.
fn ext(path: &str) -> String {
    let raw = extname(path);
    raw.strip_prefix('.').unwrap_or(&raw).to_ascii_lowercase()
}

/// Node `path.basename(path)` without an extension argument.
fn basename(path: &str) -> String {
    let bytes = path.as_bytes();
    let mut end = bytes.len();
    while end > 0 && is_separator(bytes[end - 1]) {
        end -= 1;
    }
    if end == 0 {
        return String::new();
    }
    let mut start = end;
    while start > 0 && !is_separator(bytes[start - 1]) {
        start -= 1;
    }
    path[start..end].to_string()
}

/// Node `path.basename(file, path.extname(file))`.
fn basename_without_ext(path: &str) -> String {
    let base = basename(path);
    let raw_ext = extname(path);
    if !raw_ext.is_empty() && base.ends_with(&raw_ext) {
        base[..base.len() - raw_ext.len()].to_string()
    } else {
        base
    }
}

fn read_text(path: &str) -> R<String> {
    let bytes = fs::read(path).map_err(|error| format!("读取文件失败: {error}"))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn parse_json(text: &str) -> R<Value> {
    serde_json::from_str(text).map_err(|error| format!("JSON 解析失败：{error}"))
}

fn is_js_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(value) => *value,
        Value::Number(value) => value.as_f64().is_some_and(|number| number != 0.0),
        Value::String(value) => !value.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn is_js_falsy(value: &Value) -> bool {
    !is_js_truthy(value)
}

/// Return a raw CLI option as a string. Missing and null options are absent.
fn raw_option(v: &Value, key: &str) -> Option<String> {
    match v.get(key) {
        None | Some(Value::Null) => None,
        Some(Value::String(text)) => Some(text.clone()),
        Some(Value::Bool(flag)) => Some(if *flag { "true" } else { "false" }.to_string()),
        Some(Value::Number(number)) => Some(number.to_string()),
        Some(other) => Some(other.to_string()),
    }
}

/// JS truthiness for an option value (`""` is ignored by `if (v.key)`).
fn truthy_option(v: &Value, key: &str) -> Option<String> {
    raw_option(v, key).filter(|text| !text.is_empty())
}

/// Approximate JavaScript `Number(value)` for CLI strings.
fn js_number(raw: &str) -> f64 {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return 0.0;
    }
    let unsigned = trimmed;
    let radix = if let Some(rest) = unsigned
        .strip_prefix("0x")
        .or_else(|| unsigned.strip_prefix("0X"))
    {
        Some((rest, 16))
    } else if let Some(rest) = unsigned
        .strip_prefix("0b")
        .or_else(|| unsigned.strip_prefix("0B"))
    {
        Some((rest, 2))
    } else if let Some(rest) = unsigned
        .strip_prefix("0o")
        .or_else(|| unsigned.strip_prefix("0O"))
    {
        Some((rest, 8))
    } else {
        None
    };
    if let Some((digits, radix)) = radix {
        if !digits.is_empty() {
            if let Ok(value) = u128::from_str_radix(digits, radix) {
                return value as f64;
            }
        }
        return f64::NAN;
    }
    trimmed.parse::<f64>().unwrap_or(f64::NAN)
}

fn number(value: &str, min: f64, max: f64) -> R<f64> {
    let parsed = js_number(value);
    if !parsed.is_finite() || parsed < min || parsed > max {
        return Err(format!("无效数值 {value}"));
    }
    Ok(parsed)
}

fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}

fn js_round_i64(value: f64) -> i64 {
    if !value.is_finite() {
        return 0;
    }
    let rounded = js_round(value);
    if rounded >= MAX_SAFE_INTEGER as f64 {
        MAX_SAFE_INTEGER
    } else if rounded <= -(MAX_SAFE_INTEGER as f64) {
        -MAX_SAFE_INTEGER
    } else {
        rounded as i64
    }
}

/// Serialize a JS number so integral values remain JSON integers.
fn js_number_value(value: f64) -> Value {
    if !value.is_finite() {
        return Value::Null;
    }
    let integral = value.fract() == 0.0;
    if integral && value >= -(MAX_SAFE_INTEGER as f64) && value <= MAX_SAFE_INTEGER as f64 {
        Value::from(value as i64)
    } else {
        Number::from_f64(value)
            .map(Value::Number)
            .unwrap_or(Value::Null)
    }
}

/// Extract the duration option with the old CLI's default minimum of zero.
fn duration_ms(v: &Value) -> R<i64> {
    let raw = raw_option(v, "duration").unwrap_or_else(|| "0".to_string());
    let seconds = number(&raw, 0.0, f64::INFINITY)?;
    Ok(js_round_i64(seconds * 1000.0))
}

fn limit_ms(v: &Value) -> R<i64> {
    let raw = raw_option(v, "limit").unwrap_or_else(|| "5".to_string());
    let seconds = number(&raw, 0.1, 60.0)?;
    Ok(js_round_i64(seconds * 1000.0))
}

fn spread_into(target: &mut Map<String, Value>, source: &Value) {
    match source {
        Value::Object(map) => {
            for (key, value) in map {
                target.insert(key.clone(), value.clone());
            }
        }
        Value::Array(items) => {
            for (index, value) in items.iter().enumerate() {
                target.insert(index.to_string(), value.clone());
            }
        }
        Value::String(text) => {
            for (index, ch) in text.chars().enumerate() {
                target.insert(index.to_string(), Value::String(ch.to_string()));
            }
        }
        _ => {}
    }
}

fn spread_merge(base: Option<&Value>, over: &Value) -> Value {
    let mut map = Map::new();
    if let Some(base) = base {
        spread_into(&mut map, base);
    }
    spread_into(&mut map, over);
    Value::Object(map)
}

/// Lenient base64 decoding comparable to Node `Buffer.from(text, "base64")`.
fn decode_base64_lenient(text: &str) -> R<Vec<u8>> {
    let mut clean: Vec<u8> = Vec::with_capacity(text.len());
    for byte in text.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'+' | b'/' => clean.push(byte),
            b'-' => clean.push(b'+'),
            b'_' => clean.push(b'/'),
            b'=' => break,
            _ => {}
        }
    }
    while clean.len() % 4 != 0 {
        clean.push(b'=');
    }
    STANDARD
        .decode(&clean)
        .map_err(|_| "嵌入素材编码无效".to_string())
}

/// Write bytes through a temporary file in the destination directory and
/// atomically publish them without replacing an existing path.
fn write_new_atomic(target: &str, bytes: &[u8]) -> R<()> {
    let path = Path::new(target);
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let mut temp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("写入文件失败: {error}"))?;
    temp.as_file_mut()
        .write_all(bytes)
        .map_err(|error| format!("写入文件失败: {error}"))?;
    temp.as_file_mut()
        .flush()
        .map_err(|error| format!("写入文件失败: {error}"))?;
    temp.as_file()
        .sync_all()
        .map_err(|error| format!("写入文件失败: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(temp.path(), fs::Permissions::from_mode(0o644));
    }
    match temp.persist_noclobber(path) {
        Ok(_) => {
            if let Ok(directory) = fs::File::open(parent) {
                let _ = directory.sync_all();
            }
            Ok(())
        }
        Err(error) => {
            if error.error.kind() == std::io::ErrorKind::AlreadyExists {
                Err(format!("文件已存在: {target}"))
            } else {
                Err(format!("写入文件失败: {}", error.error))
            }
        }
    }
}

pub fn run(cmd: &str, file: &str, out: Option<&str>, v: &Value) -> R<String> {
    if ![
        "init", "pack", "edit", "inspect", "extract", "qc", "fix", "preview",
    ]
    .contains(&cmd)
    {
        return Err(format!("用法见 nerolisubs help {cmd}"));
    }
    let init = cmd == "init";
    let job = matches!(cmd, "preview" | "qc" | "fix");
    let out_option = out.filter(|path| !path.is_empty());
    if file.is_empty()
        || (matches!(cmd, "init" | "inspect" | "qc") && out_option.is_some())
        || (!matches!(cmd, "init" | "inspect" | "qc") && out_option.is_none())
    {
        return Err(format!("用法见 nerolisubs help {cmd}"));
    }
    let out_path: Option<String> = if init {
        Some(file.to_string())
    } else {
        out_option.map(str::to_string)
    };
    if let Some(target) = &out_path {
        if cmd != "extract" {
            let target_ext = ext(target);
            let valid = if cmd == "preview" {
                target_ext == "png"
            } else {
                matches!(target_ext.as_str(), "json" | "nsubs")
            };
            if !valid {
                return Err("输出扩展名错误".into());
            }
        }
    }

    let kind = ext(file);
    let audio_only = cmd == "qc" && !matches!(kind.as_str(), "json" | "nsubs");
    if !init && !audio_only && !matches!(kind.as_str(), "json" | "nsubs") && cmd != "pack" {
        return Err("需要 .nsubs 或 JSON 工程".into());
    }

    let mut p: Value = if init || audio_only {
        json!({"slides": []})
    } else if kind == "nsubs" {
        let bytes = fs::read(file).map_err(|error| format!("读取工程失败: {error}"))?;
        archive::unpack(&bytes)?
    } else if kind == "json" {
        parse_json(&read_text(file)?)?
    } else if kind == "txt" {
        json!({"slides": [], "editor": {"draft": read_text(file)?}})
    } else {
        Value::Null
    };

    if is_js_falsy(&p) {
        let text = read_text(file)?;
        let mode = raw_option(v, "mode")
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "auto".to_string());
        let parsed =
            formats::parse_with_options(&text, &kind, &mode, limit_ms(v)?, duration_ms(v)?)?;
        let cues = parsed
            .get("cues")
            .ok_or_else(|| "没有读到字幕，请检查文件格式".to_string())?;
        let meta = parsed.get("meta").cloned().unwrap_or_else(|| json!({}));
        let serialized = formats::serialize(cues, "json", &meta, 0)?;
        p = parse_json(&serialized)?;
    }

    if cmd == "inspect" {
        let mut rest = Map::new();
        spread_into(&mut rest, &p);
        rest.remove("audioBase64");
        let background = rest.remove("background");
        if let Some(background) = background {
            if is_js_truthy(&background) {
                let mut settings = Map::new();
                spread_into(&mut settings, &background);
                settings.remove("data");
                rest.insert("background".into(), Value::Object(settings));
            }
        }
        return serde_json::to_string_pretty(&Value::Object(rest))
            .map_err(|error| error.to_string());
    }

    if cmd == "extract" {
        let asset = raw_option(v, "asset").unwrap_or_else(|| "audio".to_string());
        let data = if asset == "audio" {
            p.get("audioBase64").and_then(Value::as_str)
        } else if asset == "background" {
            p.get("background")
                .and_then(|background| background.get("data"))
                .and_then(Value::as_str)
                .and_then(|uri| uri.split_once(',').map(|(_, payload)| payload))
        } else {
            None
        }
        .filter(|payload| !payload.is_empty())
        .ok_or_else(|| "没有对应的嵌入素材".to_string())?;
        let bytes = decode_base64_lenient(data)?;
        let target = out_path
            .as_deref()
            .ok_or_else(|| format!("用法见 nerolisubs help {cmd}"))?;
        write_new_atomic(target, &bytes)?;
        return Ok(String::new());
    }

    let mut p = match p {
        Value::Object(map) => map,
        _ => return Err("工程格式无效".into()),
    };

    if let Some(patch_path) = truthy_option(v, "patch") {
        let patch_raw = parse_json(&read_text(&patch_path)?)?;
        if patch_raw.is_null() {
            return Err("补丁格式无效".into());
        }
        let mut patch = Map::new();
        spread_into(&mut patch, &patch_raw);
        for key in ["editor", "background"] {
            if let Some(value) = patch.get(key).cloned() {
                if is_js_truthy(&value) {
                    let merged = spread_merge(p.get(key), &value);
                    patch.insert(key.to_string(), merged);
                }
            }
        }
        let mut next = Map::new();
        for (key, value) in &p {
            next.insert(key.clone(), value.clone());
        }
        for (key, value) in patch {
            next.insert(key, value);
        }
        p = next;
    }

    p.insert("nerolisubs".into(), Value::from(1));
    if p.get("title").map_or(true, Value::is_null) {
        p.insert("title".into(), Value::String(basename_without_ext(file)));
    }

    let layout = match raw_option(v, "layout") {
        Some(value) => value,
        None => match p.get("layout") {
            None | Some(Value::Null) => "portrait".to_string(),
            Some(Value::String(value)) => value.clone(),
            Some(_) => return Err("无效版式".into()),
        },
    };
    if !LAYOUTS.contains(&layout.as_str()) {
        return Err("无效版式".into());
    }
    p.insert("layout".into(), Value::String(layout));

    let source_variant = match raw_option(v, "source") {
        Some(value) => value,
        None => match p.get("sourceVariant") {
            None | Some(Value::Null) => "auto".to_string(),
            Some(Value::String(value)) => value.clone(),
            Some(_) => return Err("无效字形".into()),
        },
    };
    let font_variant = match raw_option(v, "target") {
        Some(value) => value,
        None => match p.get("fontVariant") {
            None | Some(Value::Null) => "sc".to_string(),
            Some(Value::String(value)) => value.clone(),
            Some(_) => return Err("无效字形".into()),
        },
    };
    p.insert(
        "sourceVariant".into(),
        Value::String(source_variant.clone()),
    );
    p.insert("fontVariant".into(), Value::String(font_variant.clone()));
    if !SOURCE_VARIANTS.contains(&source_variant.as_str())
        || !FONT_VARIANTS.contains(&font_variant.as_str())
    {
        return Err("无效字形".into());
    }

    if p.get("editor").map_or(true, Value::is_null) {
        p.insert("editor".into(), json!({}));
    }
    if let Some(mode) = truthy_option(v, "mode") {
        let editor = p
            .get_mut("editor")
            .and_then(Value::as_object_mut)
            .ok_or_else(|| "工程格式无效".to_string())?;
        editor.insert("mode".into(), Value::String(mode));
    }
    let editor_mode = p
        .get("editor")
        .and_then(Value::as_object)
        .and_then(|editor| editor.get("mode"));
    let valid_mode = match editor_mode {
        None | Some(Value::Null) => true,
        Some(Value::String(mode)) => MODES.contains(&mode.as_str()),
        Some(_) => false,
    };
    if !valid_mode {
        return Err("无效文稿模式".into());
    }
    if let Some(limit) = truthy_option(v, "limit") {
        let parsed = number(&limit, 0.1, 60.0)?;
        let editor = p
            .get_mut("editor")
            .and_then(Value::as_object_mut)
            .ok_or_else(|| "工程格式无效".to_string())?;
        editor.insert("limit".into(), js_number_value(parsed));
    }
    if let Some(draft_path) = truthy_option(v, "draft") {
        let draft = read_text(&draft_path)?;
        let editor = p
            .get_mut("editor")
            .and_then(Value::as_object_mut)
            .ok_or_else(|| "工程格式无效".to_string())?;
        editor.insert("draft".into(), Value::String(draft));
        editor.insert("joins".into(), Value::Array(Vec::new()));
    }

    let audio = truthy_option(v, "audio").or_else(|| {
        if audio_only {
            Some(file.to_string())
        } else {
            None
        }
    });
    if let Some(audio_path) = audio {
        let bytes = fs::read(&audio_path).map_err(|error| format!("读取音频失败: {error}"))?;
        let name = basename(&audio_path);
        let audio_ext = ext(&audio_path);
        let mime = match audio_ext.as_str() {
            "mp3" => "mpeg",
            "m4a" => "mp4",
            other => other,
        };
        p.insert("audio".into(), Value::String(format!("./{name}")));
        p.insert("audioBase64".into(), Value::String(STANDARD.encode(&bytes)));
        p.insert("audioType".into(), Value::String(format!("audio/{mime}")));
        p.remove("quality");
    }
    if matches!(cmd, "pack" | "fix" | "qc") && !p.get("audioBase64").is_some_and(is_js_truthy) {
        return Err("请用 --audio 指定音频".into());
    }

    if let Some(background_path) = truthy_option(v, "background") {
        let mime = match ext(&background_path).as_str() {
            "png" => "png",
            "jpg" | "jpeg" => "jpeg",
            "webp" => "webp",
            _ => return Err("背景支持 PNG、JPEG 或 WebP".into()),
        };
        let bytes = fs::read(&background_path).map_err(|error| format!("读取背景失败: {error}"))?;
        let data = format!("data:image/{mime};base64,{}", STANDARD.encode(&bytes));
        let mut background = Map::new();
        if let Some(existing) = p.get("background") {
            spread_into(&mut background, existing);
        }
        background.insert("data".into(), Value::String(data));
        p.insert("background".into(), Value::Object(background));
    }
    if let Some(mask) = truthy_option(v, "mask") {
        let has_data = p
            .get("background")
            .and_then(Value::as_object)
            .and_then(|background| background.get("data"))
            .is_some_and(is_js_truthy);
        if !has_data || !matches!(mask.as_str(), "on" | "off") {
            return Err("需要背景图片和 --mask on|off".into());
        }
        let background = p
            .get_mut("background")
            .and_then(Value::as_object_mut)
            .ok_or_else(|| "工程格式无效".to_string())?;
        background.insert("mask".into(), Value::Bool(mask == "on"));
    }
    if p.get("background").is_some_and(is_js_truthy) {
        let has_data = p
            .get("background")
            .and_then(Value::as_object)
            .and_then(|background| background.get("data"))
            .is_some_and(is_js_truthy);
        if !has_data {
            return Err("缺少背景数据".into());
        }
    }

    let parse_mode = p
        .get("editor")
        .and_then(Value::as_object)
        .and_then(|editor| editor.get("mode"))
        .and_then(Value::as_str)
        .filter(|mode| !mode.is_empty())
        .unwrap_or("auto")
        .to_string();
    let mut small = Map::new();
    for (key, value) in &p {
        if key != "audioBase64" {
            small.insert(key.clone(), value.clone());
        }
    }
    let small_text =
        serde_json::to_string(&Value::Object(small)).map_err(|error| error.to_string())?;
    let parsed = formats::parse_with_options(&small_text, "json", &parse_mode, 5000, 0)?;
    let mut cues = parsed
        .get("cues")
        .cloned()
        .ok_or_else(|| "工程缺少 slides 数组".to_string())?;
    let mut ops: Vec<Value> = Vec::new();
    if let Some(shift) = truthy_option(v, "shift") {
        let seconds = number(&shift, f64::NEG_INFINITY, f64::INFINITY)?;
        ops.push(json!({
            "op": "shift",
            "ms": js_number_value(js_round(seconds * 1000.0)),
        }));
    }
    if let Some(group) = truthy_option(v, "group") {
        let parts: Vec<&str> = group.split('-').collect();
        let first = js_number(parts.first().copied().unwrap_or(""));
        let last = js_number(parts.get(1).copied().unwrap_or(""));
        ops.push(json!({
            "op": "group",
            "first": js_number_value(first - 1.0),
            "last": js_number_value(last - 1.0),
        }));
    }
    if let Some(split) = truthy_option(v, "split") {
        let index = js_number(&split);
        ops.push(json!({
            "op": "split",
            "first": js_number_value(index - 1.0),
        }));
    }
    if let Some(ops_path) = truthy_option(v, "ops") {
        let batch = parse_json(&read_text(&ops_path)?)?;
        let Some(items) = batch.as_array() else {
            return Err("请提供非空操作数组".into());
        };
        if items.is_empty() {
            return Err("请提供非空操作数组".into());
        }
        ops.extend(items.iter().cloned());
    }

    let duration = duration_ms(v)?;
    if !ops.is_empty() {
        let state = json!({
            "cues": cues.clone(),
            "editor": p.get("editor").cloned().unwrap_or_else(|| json!({})),
        });
        let result = edit::transform_with_options(&state, &Value::Array(ops), duration, true)?;
        cues = result
            .get("cues")
            .cloned()
            .ok_or_else(|| "文档 cues 字段格式无效".to_string())?;
        let editor = result
            .get("editor")
            .cloned()
            .ok_or_else(|| "文档 editor 字段格式无效".to_string())?;
        p.insert("editor".into(), editor);
    } else {
        let allow_empty = init
            || cmd == "edit"
            || job
            || p.get("editor")
                .and_then(Value::as_object)
                .and_then(|editor| editor.get("draft"))
                .is_some_and(is_js_truthy);
        edit::validate(&cues, duration, allow_empty)?;
    }

    let slides_json = formats::serialize(&cues, "json", &json!({}), 0)?;
    let slides_root = parse_json(&slides_json)?;
    let slides = slides_root
        .get("slides")
        .cloned()
        .ok_or_else(|| "工程缺少 slides 数组".to_string())?;
    p.insert("slides".into(), slides);

    if job {
        if std::env::var("NEROLI_RENDER_PLAN")
            .ok()
            .filter(|value| !value.is_empty())
            .is_none()
        {
            return Err("请用桌面版主程序".into());
        }
        let at_raw = raw_option(v, "at").unwrap_or_else(|| "0".to_string());
        let at = number(&at_raw, 0.0, f64::INFINITY)? * 1000.0;
        let accept_risk = v.get("accept-risk").is_some_and(is_js_truthy);
        let plan = json!({
            "action": cmd,
            "out": out_path.clone().unwrap_or_default(),
            "meta": Value::Object(p),
            "cues": cues,
            "at": js_number_value(at),
            "acceptRisk": accept_risk,
        });
        return serde_json::to_string(&plan).map_err(|error| error.to_string());
    }

    let target = out_path.ok_or_else(|| format!("用法见 nerolisubs help {cmd}"))?;
    let bytes = if ext(&target) == "nsubs" {
        archive::pack(&Value::Object(p))?
    } else {
        serde_json::to_vec_pretty(&Value::Object(p)).map_err(|error| error.to_string())?
    };
    write_new_atomic(&target, &bytes)?;
    Ok(String::new())
}
