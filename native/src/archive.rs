//! Pure `.nsubs` archive packing and unpacking.
//!
//! Archives contain `project.json` plus optional media entries. Inline base64
//! media in the project value is moved into those entries by `pack`; `unpack`
//! restores inline fields without touching the filesystem.
use crate::R;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read, Write};
use std::sync::OnceLock;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAX_ARCHIVE_BYTES: usize = 256 * 1024 * 1024;
const MAX_PROJECT_JSON_BYTES: usize = 16 * 1024 * 1024;
const MAX_WAVE_BYTES: usize = 8_000 * 1_801;
const MAX_WAVE_POINTS: usize = 8_000 * 1_801 / 2;

fn re_allowed_entry() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"^(waveform\.bin|project\.json|audio\.[a-z0-9]{1,10}|background\.(png|jpeg|webp))$",
        )
        .unwrap()
    })
}

fn re_audio_ext() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\.([a-z0-9]{1,10})$").unwrap())
}

fn re_data_image() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)^data:image/(png|jpeg|webp);base64,").unwrap())
}

fn fnv1a(bytes: &[u8]) -> u32 {
    let mut hash: u32 = 2_166_136_261;
    for byte in bytes {
        hash = (hash ^ (*byte as u32)).wrapping_mul(16_777_619);
    }
    hash
}

fn clamp_channel(value: Option<&Value>) -> u8 {
    let Some(number) = value.and_then(Value::as_f64) else {
        return 0;
    };
    if !number.is_finite() || number <= 0.0 {
        0
    } else if number >= 1.0 {
        255
    } else {
        (number * 255.0).round() as u8
    }
}

fn encode_waveform(wave: Option<&Value>) -> Option<Vec<u8>> {
    let wave = wave?.as_object()?;
    let rate = wave.get("rate").and_then(Value::as_f64)?;
    if rate != 4000.0 {
        return None;
    }
    let left = wave.get("left")?.as_array()?;
    let right = wave.get("right")?.as_array()?;
    if left.is_empty() || left.len() != right.len() || left.len() > MAX_WAVE_POINTS {
        return None;
    }
    let mut bytes = Vec::with_capacity(left.len() * 2);
    for (l, r) in left.iter().zip(right.iter()) {
        bytes.push(clamp_channel(Some(l)));
        bytes.push(clamp_channel(Some(r)));
    }
    Some(bytes)
}

fn media_extension(audio: Option<&str>) -> String {
    audio
        .and_then(|s| re_audio_ext().captures(s))
        .and_then(|cap| cap.get(1))
        .map(|m| m.as_str().to_ascii_lowercase())
        .unwrap_or_else(|| "bin".to_string())
}

fn decode_base64(text: &str) -> R<Vec<u8>> {
    STANDARD
        .decode(text)
        .map_err(|_| "工程内容编码无效".to_string())
}

/// Pack a project value into a `.nsubs` archive. Inline `audioBase64` and
/// `background.data` are moved into dedicated media entries.
pub fn pack(project: &Value) -> R<Vec<u8>> {
    pack_with_media(project, None, None)
}

/// Pack a project with an explicit audio buffer and optional cached waveform.
///
/// `audio` follows the desktop behavior: an explicitly supplied buffer is used
/// instead of `audioBase64`, and only that buffer is considered for waveform
/// caching. Cached waveform data stays optional and is ignored for small
/// archives that do not have room for it.
pub fn pack_with_media(
    project: &Value,
    audio: Option<&[u8]>,
    waveform: Option<&Value>,
) -> R<Vec<u8>> {
    let mut manifest = project
        .as_object()
        .cloned()
        .ok_or_else(|| "工程格式无效".to_string())?;
    let mut assets = Map::new();
    assets.insert("version".into(), Value::from(1));
    let mut files: BTreeMap<String, Vec<u8>> = BTreeMap::new();

    let inline_audio = manifest.remove("audioBase64");
    let audio_bytes: Option<Vec<u8>> = if let Some(bytes) = audio {
        Some(bytes.to_vec())
    } else {
        match inline_audio {
            Some(Value::String(text)) if !text.is_empty() => Some(decode_base64(&text)?),
            Some(Value::String(_)) | Some(Value::Null) | None => None,
            Some(_) => return Err("无效音频数据".into()),
        }
    };
    if let Some(bytes) = audio_bytes {
        let ext = media_extension(manifest.get("audio").and_then(Value::as_str));
        let name = format!("audio.{ext}");
        assets.insert("audio".into(), Value::String(name.clone()));
        files.insert(name, bytes);
    }

    if let Some(background) = manifest.get("background") {
        if let Some(data) = background.get("data") {
            let truthy = match data {
                Value::Null => false,
                Value::Bool(v) => *v,
                Value::Number(n) => n.as_f64().is_some_and(|v| v != 0.0),
                Value::String(s) => !s.is_empty(),
                Value::Array(_) | Value::Object(_) => true,
            };
            if truthy {
                let text = data.as_str().ok_or_else(|| "无效背景图片".to_string())?;
                let cap = re_data_image()
                    .captures(text)
                    .ok_or_else(|| "无效背景图片".to_string())?;
                let mime = cap.get(1).unwrap().as_str().to_ascii_lowercase();
                let encoded = &text[cap.get(0).unwrap().end()..];
                let bytes = STANDARD
                    .decode(encoded)
                    .map_err(|_| "无效背景图片".to_string())?;
                let name = format!("background.{mime}");
                assets.insert("background".into(), Value::String(name.clone()));
                files.insert(name, bytes);
                if let Some(bg) = manifest
                    .get_mut("background")
                    .and_then(Value::as_object_mut)
                {
                    bg.remove("data");
                }
            }
        }
    }

    let peaks = if audio.is_some()
        && manifest
            .get("quality")
            .and_then(|quality| quality.get("encodedAAC"))
            .and_then(Value::as_bool)
            == Some(true)
    {
        encode_waveform(waveform)
    } else {
        None
    };
    if let (Some(audio_bytes), Some(peaks)) = (audio, peaks.as_ref()) {
        let media_size: usize = files.values().map(Vec::len).sum();
        if media_size
            .checked_add(peaks.len())
            .and_then(|n| n.checked_add(MAX_PROJECT_JSON_BYTES))
            .is_some_and(|n| n <= MAX_ARCHIVE_BYTES)
        {
            assets.insert(
                "waveform".into(),
                json!({"version":1,"source":fnv1a(audio_bytes),"digest":fnv1a(peaks)}),
            );
            files.insert("waveform.bin".into(), peaks.clone());
        }
    }

    manifest.insert("nerolisubs".into(), Value::from(1));
    manifest.insert("assets".into(), Value::Object(assets));
    let project_json = serde_json::to_vec_pretty(&Value::Object(manifest))
        .map_err(|_| "工程格式无效".to_string())?;
    if project_json.len() > MAX_PROJECT_JSON_BYTES {
        return Err("工程过大".into());
    }
    let media_total: usize = files.values().map(Vec::len).sum();
    if media_total
        .checked_add(project_json.len())
        .is_none_or(|n| n > MAX_ARCHIVE_BYTES)
    {
        return Err("工程过大".into());
    }

    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for (name, bytes) in &files {
        writer
            .start_file(name.as_str(), stored)
            .map_err(|_| "工程打包失败".to_string())?;
        writer
            .write_all(bytes)
            .map_err(|_| "工程打包失败".to_string())?;
    }
    let compressed = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .compression_level(Some(6));
    writer
        .start_file("project.json", compressed)
        .map_err(|_| "工程打包失败".to_string())?;
    writer
        .write_all(&project_json)
        .map_err(|_| "工程打包失败".to_string())?;
    let cursor = writer.finish().map_err(|_| "工程打包失败".to_string())?;
    Ok(cursor.into_inner())
}

/// Unpack a `.nsubs` archive into its project value, restoring inline media.
pub fn unpack(bytes: &[u8]) -> R<Value> {
    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|_| "工程文件损坏".to_string())?;
    let mut seen = BTreeSet::new();
    let mut files: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut total: u64 = 0;

    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|_| "工程文件损坏".to_string())?;
        let name = entry.name().to_string();
        if seen.contains(&name) || !re_allowed_entry().is_match(&name) {
            return Err("工程文件名异常".into());
        }
        let declared = entry.size();
        if name == "waveform.bin" && declared > MAX_WAVE_BYTES as u64 {
            // Waveform cache is optional and can be discarded safely.
            continue;
        }
        seen.insert(name.clone());
        total = total
            .checked_add(declared)
            .ok_or_else(|| "工程过大".to_string())?;
        if total > MAX_ARCHIVE_BYTES as u64
            || (name == "project.json" && declared > MAX_PROJECT_JSON_BYTES as u64)
        {
            return Err("工程过大".into());
        }
        let limit = if name == "project.json" {
            MAX_PROJECT_JSON_BYTES
        } else {
            MAX_ARCHIVE_BYTES
        };
        let mut data = Vec::new();
        (&mut entry)
            .take(limit as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|_| "工程文件损坏".to_string())?;
        if data.len() > limit {
            return Err("工程过大".into());
        }
        if data.len() as u64 != declared {
            return Err("工程文件损坏".into());
        }
        files.insert(name, data);
    }

    let project_bytes = files
        .remove("project.json")
        .ok_or_else(|| "缺少 project.json".to_string())?;
    let root: Value =
        serde_json::from_slice(&project_bytes).map_err(|_| "工程内容无效".to_string())?;
    let mut project = root
        .as_object()
        .cloned()
        .ok_or_else(|| "不支持的工程版本".to_string())?;
    let assets = project
        .remove("assets")
        .and_then(|v| v.as_object().cloned())
        .ok_or_else(|| "不支持的工程版本".to_string())?;
    let version_ok = assets
        .get("version")
        .and_then(Value::as_f64)
        .is_some_and(|version| version == 1.0);
    if !version_ok || !project.get("slides").is_some_and(Value::is_array) {
        return Err("不支持的工程版本".into());
    }

    let mut audio: Option<Vec<u8>> = None;
    for key in ["audio", "background"] {
        let Some(path_value) = assets.get(key) else {
            continue;
        };
        if path_value.is_null() {
            continue;
        }
        let path = path_value
            .as_str()
            .ok_or_else(|| format!("缺少媒体 {key}"))?;
        let prefix = format!("{key}.");
        if !path.starts_with(&prefix) {
            return Err(format!("缺少媒体 {key}"));
        }
        let media = files.get(path).ok_or_else(|| format!("缺少媒体 {key}"))?;
        if key == "background" {
            let subtype = path.strip_prefix("background.").unwrap_or("").to_string();
            let encoded = STANDARD.encode(media);
            let mut background = project
                .get("background")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            background.insert(
                "data".into(),
                Value::String(format!("data:image/{subtype};base64,{encoded}")),
            );
            project.insert("background".into(), Value::Object(background));
        } else {
            audio = Some(media.clone());
        }
    }

    if let Some(audio) = audio {
        project.insert("audioBase64".into(), Value::String(STANDARD.encode(audio)));
    }
    Ok(Value::Object(project))
}
