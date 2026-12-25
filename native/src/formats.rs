//! Pure subtitle/project document parsing and serialization.
//!
//! All cue boundaries are integer milliseconds. Project manifests use seconds.
use crate::R;
use regex::Regex;
use serde_json::{json, Map, Number, Value};
use std::collections::BTreeMap;
use std::sync::OnceLock;

const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;
const DEFAULT_LRC_LIMIT_MS: i64 = 5_000;

/// Any value that can be viewed as a cue array.
///
/// This keeps the public value-oriented API convenient while also accepting
/// `&[Value]`, `&Vec<Value>` and fixed-size arrays in tests and callers.
pub trait CueList {
    fn cue_slice(&self) -> Option<&[Value]>;
}

impl CueList for Value {
    fn cue_slice(&self) -> Option<&[Value]> {
        self.as_array().map(Vec::as_slice)
    }
}

impl CueList for [Value] {
    fn cue_slice(&self) -> Option<&[Value]> {
        Some(self)
    }
}

impl CueList for Vec<Value> {
    fn cue_slice(&self) -> Option<&[Value]> {
        Some(self.as_slice())
    }
}

impl<const N: usize> CueList for [Value; N] {
    fn cue_slice(&self) -> Option<&[Value]> {
        Some(self.as_slice())
    }
}

fn re_lrc_time() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[(\d+:\d{1,2}(?:[.:]\d{1,3})?)\]").unwrap())
}

fn re_lrc_inline() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<\d+:\d+(?:\.\d+)?>").unwrap())
}

fn re_lrc_prefix() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^(\d+:\d+):").unwrap())
}

fn re_lrc_offset() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\[offset:([+-]?\d+)\]").unwrap())
}

fn re_block_split() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\n[ \t]*\n+").unwrap())
}

fn re_subtitle_block() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^([0-9:.,]+)\s*-->\s*([0-9:.,]+)[^\n]*\n([\s\S]+)").unwrap())
}

fn re_html_tag() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<[^>]+>").unwrap())
}

fn re_ass_override() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\{[^}]*\}").unwrap())
}

fn re_ass_break() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\\[Nn]").unwrap())
}

fn re_kana() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[\u{3041}-\u{30ff}]").unwrap())
}

fn re_hangul() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[\u{ac00}-\ud7a3\u{3131}-\u{318e}\u{1100}-\u{11ff}]").unwrap())
}

fn re_cjk() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[\u{3400}-\u{9fff}]").unwrap())
}

pub fn pad(n: i64) -> String {
    format!("{n:02}")
}

/// Format milliseconds as `HH:MM:SS.mmm` or `HH:MM:SS,mmm`.
pub fn stamp(mut t: i64, separator: char) -> String {
    t = t.max(0);
    let hours = t / 3_600_000;
    let minutes = (t / 60_000) % 60;
    let seconds = (t / 1_000) % 60;
    let millis = t % 1_000;
    format!("{hours:02}:{minutes:02}:{seconds:02}{separator}{millis:03}")
}

/// Convert a clock expression such as `00:01:02.500` into milliseconds.
pub fn ms(s: &str) -> Option<i64> {
    let normalized = s.replacen(',', ".", 1);
    let mut seconds = 0.0_f64;
    for part in normalized.split(':') {
        let n = part.trim().parse::<f64>().ok()?;
        if !n.is_finite() {
            return None;
        }
        seconds = seconds * 60.0 + n;
    }
    js_round_i64(seconds * 1000.0)
}

fn js_round_i64(value: f64) -> Option<i64> {
    if !value.is_finite() {
        return None;
    }
    let rounded = (value + 0.5).floor();
    if !rounded.is_finite()
        || rounded < -(MAX_SAFE_INTEGER as f64)
        || rounded > MAX_SAFE_INTEGER as f64
    {
        return None;
    }
    Some(rounded as i64)
}

fn seconds_to_ms(seconds: f64) -> R<i64> {
    if !seconds.is_finite() {
        return Err("字幕时间无效，请检查起止时间和音频长度".into());
    }
    js_round_i64(seconds * 1000.0).ok_or_else(|| "字幕时间无效，请检查起止时间和音频长度".into())
}

fn number_f64(value: &Value) -> Option<f64> {
    let n = value.as_f64()?;
    n.is_finite().then_some(n)
}

pub(crate) fn safe_i64(value: &Value) -> Option<i64> {
    if let Some(n) = value.as_i64() {
        return (-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER)
            .contains(&n)
            .then_some(n);
    }
    if let Some(n) = value.as_u64() {
        return (n <= MAX_SAFE_INTEGER as u64).then_some(n as i64);
    }
    let n = value.as_f64()?;
    if n.is_finite()
        && n.fract() == 0.0
        && (-MAX_SAFE_INTEGER as f64..=MAX_SAFE_INTEGER as f64).contains(&n)
    {
        Some(n as i64)
    } else {
        None
    }
}

fn is_zh(text: &str) -> bool {
    !re_kana().is_match(text) && !re_hangul().is_match(text) && re_cjk().is_match(text)
}

fn pairs_value(rows: &[String], mode: &str) -> Value {
    if !mode.contains('-') {
        let mut line = Map::new();
        line.insert(mode.to_string(), Value::String(rows.join("\n")));
        return Value::Array(vec![Value::Object(line)]);
    }
    let mut keys = mode.splitn(2, '-');
    let first = keys.next().unwrap_or("zh");
    let second = keys.next().unwrap_or("en");
    let mut result = Vec::with_capacity(rows.len().div_ceil(2));
    for chunk in rows.chunks(2) {
        let mut line = Map::new();
        line.insert(first.to_string(), Value::String(chunk[0].clone()));
        line.insert(
            second.to_string(),
            Value::String(chunk.get(1).cloned().unwrap_or_default()),
        );
        result.push(Value::Object(line));
    }
    Value::Array(result)
}

pub(crate) fn pairs(text: &str, requested_mode: &str) -> Value {
    let rows: Vec<String> = text
        .split('\n')
        .map(str::trim)
        .filter(|row| !row.is_empty())
        .map(ToOwned::to_owned)
        .collect();
    let mut mode = requested_mode.to_string();
    if mode == "auto" {
        if rows.len() == 2 && is_zh(&rows[0]) != is_zh(&rows[1]) {
            mode = if is_zh(&rows[0]) { "zh-en" } else { "en-zh" }.to_string();
        } else {
            mode = if is_zh(text) { "zh" } else { "en" }.to_string();
        }
    }
    pairs_value(&rows, &mode)
}

/// Plain text body of a cue, used by subtitle exports and validation.
pub fn body(cue: &Value) -> String {
    if cue.get("type").and_then(Value::as_str) == Some("title") {
        return ["titleEn", "titleZh", "show", "cast"]
            .iter()
            .filter_map(|key| cue.get(*key).and_then(Value::as_str))
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
    }
    let mut parts = Vec::new();
    if let Some(lines) = cue.get("lines").and_then(Value::as_array) {
        for line in lines {
            for key in ["en", "zh"] {
                if let Some(value) = line.get(key).and_then(Value::as_str) {
                    if !value.is_empty() {
                        parts.push(value.to_string());
                    }
                }
            }
        }
    }
    parts.join("\n")
}

fn push_cue(
    cues: &mut Vec<Value>,
    start: i64,
    end: i64,
    value: &str,
    mode: &str,
    extra: Map<String, Value>,
) {
    let mut cue = Map::new();
    cue.insert("type".into(), Value::String("lyric".into()));
    cue.insert("lines".into(), pairs(value, mode));
    for (key, item) in extra {
        cue.insert(key, item);
    }
    cue.insert("start".into(), Value::from(start));
    cue.insert("end".into(), Value::from(end));
    cues.push(Value::Object(cue));
}

fn normalize_text(text: &str) -> String {
    let without_bom = text.strip_prefix('\u{feff}').unwrap_or(text);
    let normalized = without_bom.replace("\r\n", "\n").replace('\r', "\n");
    normalized.trim().to_string()
}

fn normalized_ext(ext: &str) -> String {
    ext.trim().trim_start_matches('.').to_ascii_lowercase()
}

/// Parse a subtitle or JSON project document with automatic language mode,
/// a 5 second LRC gap limit and no outer audio duration.
pub fn parse(text: &str, ext: &str) -> R<Value> {
    parse_with_options(text, ext, "auto", DEFAULT_LRC_LIMIT_MS, 0)
}

/// Full CLI-compatible parser. `limit_ms` caps LRC gaps; `duration_ms` is the
/// optional audio duration used to close the final cue.
pub fn parse_with_options(
    text: &str,
    ext: &str,
    mode: &str,
    limit_ms: i64,
    duration_ms: i64,
) -> R<Value> {
    let ext = normalized_ext(ext);
    let text = normalize_text(text);
    let mut meta = Map::new();
    let mut cues: Vec<Value> = Vec::new();

    match ext.as_str() {
        "json" => parse_json_into(&text, mode, duration_ms, &mut meta, &mut cues)?,
        "nsubs" => {
            return Err("请先通过 archive::unpack 解包 .nsubs 工程".into());
        }
        "lrc" => parse_lrc_into(&text, mode, limit_ms, duration_ms, &mut cues)?,
        "ass" | "ssa" => parse_ass_into(&text, mode, &mut cues)?,
        _ => parse_srt_vtt_into(&text, &ext, mode, &mut cues)?,
    }

    if cues.is_empty()
        && !(ext == "json"
            && meta
                .get("nerolisubs")
                .and_then(Value::as_f64)
                .is_some_and(|n| n == 1.0))
    {
        return Err("没有读到字幕，请检查文件格式".into());
    }

    if cues.iter().any(|cue| {
        let start = cue.get("start").and_then(safe_i64);
        let end = cue.get("end").and_then(safe_i64);
        !matches!((start, end), (Some(s), Some(e)) if s >= 0 && e > s)
    }) {
        return Err("字幕时间无效，请检查起止时间和音频长度".into());
    }

    cues.sort_by(|a, b| {
        let a = a.get("start").and_then(safe_i64).unwrap_or(i64::MAX);
        let b = b.get("start").and_then(safe_i64).unwrap_or(i64::MAX);
        a.cmp(&b)
    });

    Ok(json!({"meta": Value::Object(meta), "cues": Value::Array(cues)}))
}

fn parse_json_into(
    text: &str,
    mode: &str,
    duration_ms: i64,
    meta: &mut Map<String, Value>,
    cues: &mut Vec<Value>,
) -> R<()> {
    let root: Value = serde_json::from_str(text).map_err(|e| format!("JSON 解析失败：{e}"))?;
    let mut root_map = root
        .as_object()
        .cloned()
        .ok_or_else(|| "工程缺少 slides 数组".to_string())?;
    let slides_value = root_map
        .remove("slides")
        .ok_or_else(|| "工程缺少 slides 数组".to_string())?;
    let mut slides = slides_value
        .as_array()
        .cloned()
        .ok_or_else(|| "工程缺少 slides 数组".to_string())?;

    for (i, slide) in slides.iter().enumerate() {
        let obj = slide
            .as_object()
            .ok_or_else(|| format!("第 {} 页时间无效", i + 1))?;
        let start = obj
            .get("start")
            .and_then(number_f64)
            .filter(|v| *v >= 0.0)
            .ok_or_else(|| format!("第 {} 页时间无效", i + 1))?;
        let _ = start;
        if let Some(end) = obj.get("end") {
            if !end.is_null() && number_f64(end).is_none() {
                return Err(format!("第 {} 页时间无效", i + 1));
            }
        }
        if obj.get("type").and_then(Value::as_str) == Some("lyric") {
            let lines = obj
                .get("lines")
                .and_then(Value::as_array)
                .ok_or_else(|| format!("第 {} 页歌词格式无效", i + 1))?;
            for line in lines {
                let line_obj = line
                    .as_object()
                    .ok_or_else(|| format!("第 {} 页歌词格式无效", i + 1))?;
                let has_string = ["zh", "en"]
                    .iter()
                    .any(|key| line_obj.get(*key).is_some_and(|value| value.is_string()));
                let bad_type = ["zh", "en"].iter().any(|key| {
                    line_obj
                        .get(*key)
                        .is_some_and(|value| !value.is_null() && !value.is_string())
                });
                if !has_string || bad_type {
                    return Err(format!("第 {} 页歌词格式无效", i + 1));
                }
            }
        }
    }

    *meta = root_map;
    slides.sort_by(|a, b| {
        let a = a.get("start").and_then(number_f64).unwrap_or(f64::INFINITY);
        let b = b.get("start").and_then(number_f64).unwrap_or(f64::INFINITY);
        a.total_cmp(&b)
    });

    for (i, slide) in slides.iter().enumerate() {
        let obj = slide.as_object().unwrap();
        let start = obj.get("start").and_then(number_f64).unwrap();
        let explicit_end = obj
            .get("end")
            .and_then(|v| if v.is_null() { None } else { number_f64(v) });
        let slide_type = obj
            .get("type")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("无法识别第 {} 页", i + 1))?;

        if slide_type == "blank" && explicit_end.is_none() {
            continue;
        }

        let mut info = obj.clone();
        info.remove("start");
        info.remove("end");
        info.remove("type");

        if slide_type != "blank"
            && slide_type != "title"
            && (slide_type != "lyric" || !info.get("lines").is_some_and(Value::is_array))
        {
            return Err(format!("无法识别第 {} 页", i + 1));
        }

        let next_start = slides
            .get(i + 1)
            .and_then(|next| next.get("start"))
            .and_then(number_f64);
        let start_ms = seconds_to_ms(start)?;
        let end_ms = if let Some(end) = explicit_end {
            seconds_to_ms(end)?
        } else if let Some(next) = next_start {
            seconds_to_ms(next)?
        } else if duration_ms > 0 {
            duration_ms
        } else {
            start_ms.saturating_add(5_000)
        };

        let mut cue = Map::new();
        cue.insert("type".into(), Value::String("lyric".into()));
        cue.insert("lines".into(), pairs("", mode));
        for (key, value) in info {
            cue.insert(key, value);
        }
        if slide_type == "blank" {
            cue.insert("lines".into(), Value::Array(Vec::new()));
        }
        cue.insert("type".into(), Value::String(slide_type.into()));
        cue.insert(
            "openEnd".into(),
            Value::Bool(explicit_end.is_none() && next_start.is_none()),
        );
        cue.insert("start".into(), Value::from(start_ms));
        cue.insert("end".into(), Value::from(end_ms));
        cues.push(Value::Object(cue));
    }
    Ok(())
}

fn parse_lrc_into(
    text: &str,
    mode: &str,
    limit_ms: i64,
    duration_ms: i64,
    cues: &mut Vec<Value>,
) -> R<()> {
    let offset = re_lrc_offset()
        .captures(text)
        .and_then(|cap| cap.get(1))
        .and_then(|m| m.as_str().parse::<i64>().ok())
        .unwrap_or(0);

    let mut map: BTreeMap<i64, String> = BTreeMap::new();
    for line in text.split('\n') {
        let without_tags = re_lrc_time().replace_all(line, "");
        let without_inline = re_lrc_inline().replace_all(&without_tags, "");
        let value = without_inline.trim().to_string();
        for cap in re_lrc_time().captures_iter(line) {
            let raw = cap.get(1).map(|m| m.as_str()).unwrap_or("");
            let prefixed = re_lrc_prefix().replace(raw, "$1.");
            let parsed = ms(&prefixed)
                .ok_or_else(|| "字幕时间无效，请检查起止时间和音频长度".to_string())?;
            let t = parsed.saturating_add(offset).max(0);
            let entry = map.entry(t).or_default();
            let old = std::mem::take(entry);
            *entry = match (old.is_empty(), value.is_empty()) {
                (true, _) => value.clone(),
                (false, true) => old,
                (false, false) => format!("{old}\n{value}"),
            };
        }
    }

    let times: Vec<i64> = map.keys().copied().collect();
    for (i, &t) in times.iter().enumerate() {
        let value = map.get(&t).cloned().unwrap_or_default();
        if value.is_empty() {
            continue;
        }
        let next = times.get(i + 1).copied();
        let mut end = next.unwrap_or(i64::MAX);
        end = end.min(t.saturating_add(limit_ms));
        if duration_ms > t {
            end = end.min(duration_ms);
        }
        let mut extra = Map::new();
        extra.insert(
            "lrcUntil".into(),
            next.map(Value::from).unwrap_or(Value::Null),
        );
        push_cue(cues, t, end, &value, mode, extra);
    }
    Ok(())
}

fn parse_ass_into(text: &str, mode: &str, cues: &mut Vec<Value>) -> R<()> {
    for line in text.split('\n') {
        if !line
            .get(..9)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("dialogue:"))
        {
            continue;
        }
        let fields: Vec<&str> = line.split(',').collect();
        if fields.len() < 10 {
            return Err("字幕时间无效，请检查起止时间和音频长度".into());
        }
        let start =
            ms(fields[1]).ok_or_else(|| "字幕时间无效，请检查起止时间和音频长度".to_string())?;
        let end =
            ms(fields[2]).ok_or_else(|| "字幕时间无效，请检查起止时间和音频长度".to_string())?;
        let joined = fields[9..].join(",");
        let no_overrides = re_ass_override().replace_all(&joined, "");
        let value = re_ass_break().replace_all(&no_overrides, "\n");
        if !value.trim().is_empty() {
            push_cue(cues, start, end, &value, mode, Map::new());
        }
    }
    Ok(())
}

fn parse_srt_vtt_into(text: &str, ext: &str, mode: &str, cues: &mut Vec<Value>) -> R<()> {
    let vtt = ext == "vtt";
    for block in re_block_split().split(text) {
        let first = block.split('\n').next().unwrap_or("");
        if vtt {
            let comment_or_header = first == "STYLE"
                || first == "REGION"
                || first == "NOTE"
                || first.starts_with("NOTE ")
                || first.starts_with("NOTE\t");
            if comment_or_header {
                continue;
            }
        }
        let Some(cap) = re_subtitle_block().captures(block) else {
            let webvtt_heading = vtt
                && (first == "WEBVTT"
                    || first.starts_with("WEBVTT ")
                    || first.starts_with("WEBVTT\t"));
            if !webvtt_heading {
                let sample: String = block.chars().take(40).collect();
                return Err(format!("字幕段格式无效：{sample}"));
            }
            continue;
        };
        let start =
            ms(&cap[1]).ok_or_else(|| "字幕时间无效，请检查起止时间和音频长度".to_string())?;
        let end =
            ms(&cap[2]).ok_or_else(|| "字幕时间无效，请检查起止时间和音频长度".to_string())?;
        let value = re_html_tag().replace_all(&cap[3], "");
        push_cue(cues, start, end, &value, mode, Map::new());
    }
    Ok(())
}

fn seconds_number(ms: i64) -> Value {
    if ms % 1_000 == 0 {
        Value::from(ms / 1_000)
    } else {
        Value::Number(Number::from_f64(ms as f64 / 1_000.0).unwrap())
    }
}

fn is_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(v) => *v,
        Value::Number(v) => v.as_f64().is_some_and(|n| n != 0.0),
        Value::String(v) => !v.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn lrc_timestamp(ms: i64) -> String {
    let total_minutes = ms / 60_000;
    let seconds = (ms / 1_000) % 60;
    let millis = ms % 1_000;
    format!("[{total_minutes:02}:{seconds:02}.{millis:03}]")
}

fn ass_time(ms: i64) -> String {
    let centis = ((ms as f64 / 10.0) + 0.5).floor() as i64;
    let hours = centis / 360_000;
    let minutes = (centis / 6_000) % 60;
    let seconds = (centis / 100) % 60;
    let cs = centis % 100;
    format!("{hours}:{minutes:02}:{seconds:02}.{cs:02}")
}

fn ass_text(cue: &Value) -> String {
    body(cue)
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\\N")
}

fn serialize_ass(cues: &[&Value], ssa: bool) -> String {
    let script_type = if ssa { "v4.00" } else { "v4.00+" };
    let styles = if ssa { "[V4 Styles]" } else { "[V4+ Styles]" };
    let dialogue_prefix = if ssa {
        "Dialogue: Marked=0"
    } else {
        "Dialogue: 0"
    };
    let event_format = if ssa {
        "Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
    } else {
        "Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
    };
    let mut out = format!(
        "[Script Info]\nScriptType: {script_type}\nPlayResX: 1920\nPlayResY: 1080\n\n{styles}\nStyle: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\n\n[Events]\nFormat: {event_format}\n"
    );
    for cue in cues {
        let start = cue.get("start").and_then(safe_i64).unwrap_or(0);
        let end = cue.get("end").and_then(safe_i64).unwrap_or(start);
        out.push_str(&format!(
            "{dialogue_prefix},{},{},Default,,0,0,0,,{}\n",
            ass_time(start),
            ass_time(end),
            ass_text(cue)
        ));
    }
    out.trim_end().to_string()
}

/// Serialize cues to JSON, SRT, VTT, LRC, ASS or SSA.
///
/// `duration` is an optional audio duration in milliseconds. When positive,
/// JSON export rejects cues extending past it.
pub fn serialize<C: CueList + ?Sized>(
    cues: &C,
    ext: &str,
    meta: &Value,
    duration: i64,
) -> R<String> {
    let list = cues
        .cue_slice()
        .ok_or_else(|| "字幕列表格式无效".to_string())?;
    let ext = normalized_ext(ext);

    if list.is_empty() && ext != "json" {
        return Err("请先添加字幕".into());
    }

    if ext == "json" {
        let mut root = meta.as_object().cloned().unwrap_or_default();
        let mut slides = Vec::with_capacity(list.len());
        for (i, cue) in list.iter().enumerate() {
            let obj = cue
                .as_object()
                .ok_or_else(|| format!("第 {} 条字幕格式无效", i + 1))?;
            let start = obj
                .get("start")
                .and_then(safe_i64)
                .ok_or_else(|| "字幕时间无效，请检查起止时间和音频长度".to_string())?;
            let end = obj
                .get("end")
                .and_then(safe_i64)
                .ok_or_else(|| "字幕时间无效，请检查起止时间和音频长度".to_string())?;
            if duration > 0 && end > duration {
                return Err(format!("第 {} 条超出音频", i + 1));
            }
            let mut slide = obj.clone();
            let cue_type = slide
                .get("type")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            slide.remove("openEnd");
            slide.remove("lrcUntil");
            let lines = slide.remove("lines");
            if cue_type == "lyric" {
                if let Some(lines) = lines {
                    slide.insert("lines".into(), lines);
                }
            }
            if !slide.get("id").is_some_and(is_truthy) {
                slide.insert("id".into(), Value::String(format!("cue_{}", i + 1)));
            }
            slide.insert("start".into(), seconds_number(start));
            slide.insert("end".into(), seconds_number(end));
            slides.push(Value::Object(slide));
        }
        root.insert("slides".into(), Value::Array(slides));
        return serde_json::to_string_pretty(&Value::Object(root)).map_err(|e| e.to_string());
    }

    let mut visible = Vec::new();
    for cue in list {
        let obj = cue.as_object().ok_or_else(|| "字幕格式无效".to_string())?;
        if obj.get("type").and_then(Value::as_str) != Some("blank") {
            visible.push(cue);
        }
    }
    if visible.is_empty() {
        return Err("没有可导出的字幕".into());
    }

    match ext.as_str() {
        "lrc" => {
            let mut lines = Vec::new();
            for cue in &visible {
                let start = cue.get("start").and_then(safe_i64).unwrap_or(0);
                let prefix = lrc_timestamp(start);
                for line in body(cue).split('\n') {
                    lines.push(format!("{prefix}{line}"));
                }
            }
            Ok(lines.join("\n"))
        }
        "ass" | "ssa" => Ok(serialize_ass(&visible, ext == "ssa")),
        _ => {
            let vtt = ext == "vtt";
            let separator = if vtt { '.' } else { ',' };
            let mut blocks = Vec::with_capacity(visible.len());
            for (i, cue) in visible.iter().enumerate() {
                let start = cue.get("start").and_then(safe_i64).unwrap_or(0);
                let end = cue.get("end").and_then(safe_i64).unwrap_or(start);
                blocks.push(format!(
                    "{}\n{} --> {}\n{}",
                    i + 1,
                    stamp(start, separator),
                    stamp(end, separator),
                    body(cue)
                ));
            }
            let mut output = blocks.join("\n\n");
            if vtt {
                output = format!("WEBVTT\n\n{output}");
            }
            Ok(output)
        }
    }
}
