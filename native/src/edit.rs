//! Pure document editing operations.
//!
//! This module never performs file I/O, owns undo/redo history, or talks to a
//! GUI session. A batch is applied to a cloned state and either returns the
//! completed document or leaves the caller's value untouched.
use crate::formats::{body, pairs, safe_i64, CueList};
use crate::R;
use serde_json::{json, Map, Number, Value};
use std::collections::BTreeSet;

const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

/// Any value that can be viewed as an ordered operation array.
pub trait OperationList {
    fn operation_slice(&self) -> Option<&[Value]>;
}

impl OperationList for Value {
    fn operation_slice(&self) -> Option<&[Value]> {
        self.as_array().map(Vec::as_slice)
    }
}

impl OperationList for [Value] {
    fn operation_slice(&self) -> Option<&[Value]> {
        Some(self)
    }
}

impl OperationList for Vec<Value> {
    fn operation_slice(&self) -> Option<&[Value]> {
        Some(self.as_slice())
    }
}

impl<const N: usize> OperationList for [Value; N] {
    fn operation_slice(&self) -> Option<&[Value]> {
        Some(self.as_slice())
    }
}

fn seconds_number(ms: i64) -> Value {
    if ms % 1_000 == 0 {
        Value::from(ms / 1_000)
    } else {
        Value::Number(Number::from_f64(ms as f64 / 1_000.0).unwrap())
    }
}

fn finite_number(value: f64) -> R<Value> {
    if value.fract() == 0.0 && value.abs() <= MAX_SAFE_INTEGER as f64 {
        return Ok(Value::from(value as i64));
    }
    Number::from_f64(value)
        .map(Value::Number)
        .ok_or_else(|| "字幕时间无效".to_string())
}

fn safe_add(a: i64, b: i64) -> Option<i64> {
    let result = a.checked_add(b)?;
    (-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER)
        .contains(&result)
        .then_some(result)
}

fn js_round(value: f64) -> Option<i64> {
    if !value.is_finite() {
        return None;
    }
    let rounded = (value + 0.5).floor();
    if rounded < -(MAX_SAFE_INTEGER as f64) || rounded > MAX_SAFE_INTEGER as f64 {
        return None;
    }
    Some(rounded as i64)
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

fn cue_start(cue: &Value) -> Option<i64> {
    cue.get("start").and_then(safe_i64)
}

fn sort_cues(cues: &mut [Value]) {
    cues.sort_by(|a, b| {
        let a = cue_start(a).unwrap_or(i64::MAX);
        let b = cue_start(b).unwrap_or(i64::MAX);
        a.cmp(&b)
    });
}

/// Validate and summarize a cue array as `{count, overlaps, end}` where `end`
/// is expressed in seconds. This mirrors the CLI `check` report.
pub fn check<C: CueList + ?Sized>(cues: &C) -> Value {
    let Some(list) = cues.cue_slice() else {
        return json!({"count":0,"overlaps":0,"end":0});
    };
    let mut end = 0_i64;
    let mut overlaps = 0_usize;
    for cue in list {
        let Some(start) = cue_start(cue) else {
            continue;
        };
        let Some(cue_end) = cue.get("end").and_then(safe_i64) else {
            continue;
        };
        if start < end {
            overlaps += 1;
        }
        end = end.max(cue_end);
    }
    json!({"count": list.len(), "overlaps": overlaps, "end": seconds_number(end)})
}

/// Validate timeline invariants. The returned value is the same report emitted
/// by `check`.
pub fn validate<C: CueList + ?Sized>(cues: &C, duration_ms: i64, allow_empty: bool) -> R<Value> {
    let list = cues
        .cue_slice()
        .ok_or_else(|| "字幕列表格式无效".to_string())?;
    let mut end = 0_i64;
    let mut reserved = 0_i64;
    let mut overlaps = 0_usize;
    for (index, cue) in list.iter().enumerate() {
        let start =
            cue_start(cue).ok_or_else(|| format!("第 {} 条为空、越界或标题重叠", index + 1))?;
        let cue_end = cue
            .get("end")
            .and_then(safe_i64)
            .ok_or_else(|| format!("第 {} 条为空、越界或标题重叠", index + 1))?;
        let cue_type = cue.get("type").and_then(Value::as_str).unwrap_or("");
        let invalid = start < 0
            || cue_end <= start
            || (duration_ms > 0 && cue_end > duration_ms)
            || start < reserved
            || (cue_type != "lyric" && start < end)
            || (!allow_empty && cue_type != "blank" && body(cue).trim().is_empty());
        if invalid {
            return Err(format!("第 {} 条为空、越界或标题重叠", index + 1));
        }
        if start < end {
            overlaps += 1;
        }
        if cue_type != "lyric" {
            reserved = cue_end;
        }
        end = end.max(cue_end);
    }
    Ok(json!({"count": list.len(), "overlaps": overlaps, "end": seconds_number(end)}))
}

fn allowed_and_required(op: &str) -> Option<(&'static [&'static str], &'static [&'static str])> {
    Some(match op {
        "group" => (&["op", "first", "last"], &["first", "last"]),
        "split" => (&["op", "first", "last"], &["first"]),
        "shift" => (&["op", "ms"], &["ms"]),
        "insert" => (&["op", "cue"], &["cue"]),
        "replace" => (&["op", "index", "cue"], &["index", "cue"]),
        "remove" => (&["op", "index"], &["index"]),
        "retime" => (&["op", "index", "start", "end"], &["index", "start", "end"]),
        "draft" => (&["op", "text"], &["text"]),
        "joinDraft" => (&["op", "first", "last"], &["first", "last"]),
        "splitDraft" => (&["op", "first", "last"], &["first"]),
        "timeDraft" => (&["op", "index", "start", "end"], &["start", "end"]),
        _ => return None,
    })
}

fn validate_operation(action: &Value) -> R<String> {
    let obj = action
        .as_object()
        .ok_or_else(|| "操作或参数无效".to_string())?;
    let op = obj
        .get("op")
        .and_then(Value::as_str)
        .ok_or_else(|| "操作或参数无效".to_string())?;
    let (allowed, required) =
        allowed_and_required(op).ok_or_else(|| "操作或参数无效".to_string())?;
    for key in obj.keys() {
        if !allowed.contains(&key.as_str()) {
            return Err(format!("无效参数 {key}"));
        }
    }
    for key in required {
        if !obj.contains_key(*key) {
            return Err("操作或参数无效".into());
        }
    }
    for key in ["first", "last", "index", "start", "end"] {
        if let Some(value) = obj.get(key) {
            let parsed = safe_i64(value).ok_or_else(|| format!("无效参数 {key}"))?;
            if parsed < 0 {
                return Err(format!("无效参数 {key}"));
            }
        }
    }
    if let Some(ms) = obj.get("ms") {
        safe_i64(ms).ok_or_else(|| "无效参数 ms".to_string())?;
    }
    if let Some(text) = obj.get("text") {
        if !text.is_string() {
            return Err("无效参数 text".into());
        }
    }
    if let Some(cue) = obj.get("cue") {
        if !cue.is_object() {
            return Err("操作或参数无效".into());
        }
    }
    Ok(op.to_string())
}

fn invalid_cue_shape(cue: &Value) -> R<(String, i64, i64)> {
    let obj = cue
        .as_object()
        .ok_or_else(|| "无效字幕或时间".to_string())?;
    let cue_type = obj
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| "无效字幕或时间".to_string())?;
    if !matches!(cue_type, "title" | "blank" | "lyric") {
        return Err("无效字幕或时间".into());
    }
    let start = obj
        .get("start")
        .and_then(safe_i64)
        .filter(|start| *start >= 0)
        .ok_or_else(|| "无效字幕或时间".to_string())?;
    let end = obj
        .get("end")
        .and_then(safe_i64)
        .filter(|end| *end > start)
        .ok_or_else(|| "无效字幕或时间".to_string())?;
    if cue_type == "lyric" {
        let lines = obj
            .get("lines")
            .and_then(Value::as_array)
            .ok_or_else(|| "缺少歌词".to_string())?;
        if lines.is_empty() || lines.iter().any(|line| !line.is_object()) {
            return Err("缺少歌词".into());
        }
    }
    Ok((cue_type.to_string(), start, end))
}

fn conflicts(cues: &[Value], cue_type: &str, start: i64, end: i64, except: Option<usize>) -> bool {
    cues.iter().enumerate().any(|(index, cue)| {
        if except == Some(index) {
            return false;
        }
        let other_type = cue.get("type").and_then(Value::as_str).unwrap_or("");
        let Some(other_start) = cue_start(cue) else {
            return false;
        };
        let Some(other_end) = cue.get("end").and_then(safe_i64) else {
            return false;
        };
        (cue_type != "lyric" || other_type != "lyric") && start < other_end && end > other_start
    })
}

fn member_total(members: &[Value]) -> Option<usize> {
    let mut total = 0_usize;
    for member in members {
        let count = member.get("count").and_then(safe_i64)?;
        if count < 0 {
            return None;
        }
        let count = usize::try_from(count).ok()?;
        total = total.checked_add(count)?;
    }
    Some(total)
}

fn split_cue(cue: &Value) -> R<Vec<Value>> {
    let obj = cue
        .as_object()
        .ok_or_else(|| "无效字幕或时间".to_string())?;
    let lines = obj
        .get("lines")
        .and_then(Value::as_array)
        .ok_or_else(|| "缺少歌词".to_string())?;
    let members = obj
        .get("members")
        .and_then(Value::as_array)
        .filter(|members| member_total(members) == Some(lines.len()));

    if let Some(members) = members {
        let start = obj
            .get("start")
            .and_then(safe_i64)
            .ok_or_else(|| "无效字幕或时间".to_string())?;
        let end = obj
            .get("end")
            .and_then(safe_i64)
            .ok_or_else(|| "无效字幕或时间".to_string())?;
        let span = (end - start) as f64;
        let mut position = 0_usize;
        let mut result = Vec::with_capacity(members.len());
        for member in members {
            let member_obj = member
                .as_object()
                .ok_or_else(|| "无效字幕或时间".to_string())?;
            let count = member_obj
                .get("count")
                .and_then(safe_i64)
                .and_then(|v| usize::try_from(v).ok())
                .ok_or_else(|| "无效字幕或时间".to_string())?;
            let from = member_obj
                .get("from")
                .and_then(Value::as_f64)
                .ok_or_else(|| "无效字幕或时间".to_string())?;
            let to = member_obj
                .get("to")
                .and_then(Value::as_f64)
                .ok_or_else(|| "无效字幕或时间".to_string())?;
            let mut original = member_obj.clone();
            original.remove("count");
            original.remove("from");
            original.remove("to");
            let raw_start = start
                .checked_add(js_round(from * span).ok_or_else(|| "无效字幕或时间".to_string())?)
                .ok_or_else(|| "无效字幕或时间".to_string())?;
            let member_start = raw_start.min(end - 1);
            let next_start = (member_start + 1).min(end);
            let raw_end = start
                .checked_add(js_round(to * span).ok_or_else(|| "无效字幕或时间".to_string())?)
                .ok_or_else(|| "无效字幕或时间".to_string())?;
            let member_end = next_start.max(raw_end);
            let next_position = position
                .checked_add(count)
                .filter(|next| *next <= lines.len())
                .ok_or_else(|| "无效字幕或时间".to_string())?;
            original.insert("start".into(), Value::from(member_start));
            original.insert("end".into(), Value::from(member_end));
            original.insert(
                "lines".into(),
                Value::Array(lines[position..next_position].to_vec()),
            );
            result.push(Value::Object(original));
            position = next_position;
        }
        return Ok(result);
    }

    let mut rest = obj.clone();
    rest.remove("members");
    rest.remove("lines");
    let id = rest.remove("id");
    let mut result = Vec::with_capacity(lines.len());
    for (index, line) in lines.iter().enumerate() {
        let mut item = rest.clone();
        if index == 0 {
            if let Some(id) = &id {
                item.insert("id".into(), id.clone());
            }
        }
        item.insert("lines".into(), Value::Array(vec![line.clone()]));
        result.push(Value::Object(item));
    }
    Ok(result)
}

fn timeline_edit(cues: &mut Vec<Value>, action: &Value, op: &str) -> R<()> {
    if op == "shift" {
        let shift = action.get("ms").and_then(safe_i64).unwrap_or(0);
        if cues.iter().any(|cue| {
            cue_start(cue)
                .or_else(|| cue.get("end").and_then(safe_i64))
                .is_none_or(|start| safe_add(start, shift).is_none_or(|value| value < 0))
        }) {
            return Err("无效时间偏移".into());
        }
        for cue in cues.iter_mut() {
            let Some(obj) = cue.as_object_mut() else {
                return Err("无效时间偏移".into());
            };
            let start = obj
                .get("start")
                .and_then(safe_i64)
                .ok_or_else(|| "无效时间偏移".to_string())?;
            let end = obj
                .get("end")
                .and_then(safe_i64)
                .ok_or_else(|| "无效时间偏移".to_string())?;
            let new_start = safe_add(start, shift).ok_or_else(|| "无效时间偏移".to_string())?;
            let new_end = safe_add(end, shift).ok_or_else(|| "无效时间偏移".to_string())?;
            if new_start < 0 {
                return Err("无效时间偏移".into());
            }
            obj.insert("start".into(), Value::from(new_start));
            obj.insert("end".into(), Value::from(new_end));
        }
        return Ok(());
    }

    let first = action
        .get("first")
        .and_then(safe_i64)
        .and_then(|v| usize::try_from(v).ok())
        .ok_or_else(|| "请选择连续歌词".to_string())?;
    let last = match action.get("last") {
        Some(value) => safe_i64(value)
            .and_then(|v| usize::try_from(v).ok())
            .ok_or_else(|| "请选择连续歌词".to_string())?,
        None => first,
    };
    if first > last || last >= cues.len() || (op == "group" && first == last) {
        return Err("请选择连续歌词".into());
    }
    let selected = cues[first..=last].to_vec();
    if selected
        .iter()
        .any(|cue| cue.get("type").and_then(Value::as_str) != Some("lyric"))
    {
        return Err("只能对普通字幕分组".into());
    }

    let replacements: Vec<Value> = if op == "split" {
        let mut parts = Vec::new();
        for cue in &selected {
            let line_count = cue
                .get("lines")
                .and_then(Value::as_array)
                .map(Vec::len)
                .ok_or_else(|| "缺少歌词".to_string())?;
            let has_members = cue.get("members").is_some_and(is_truthy);
            if has_members || line_count > 1 {
                parts.extend(split_cue(cue)?);
            } else {
                parts.push(cue.clone());
            }
        }
        parts
    } else {
        let group_start = cue_start(&selected[0]).ok_or_else(|| "无效字幕或时间".to_string())?;
        let group_end = selected
            .iter()
            .filter_map(|cue| cue.get("end").and_then(safe_i64))
            .max()
            .ok_or_else(|| "无效字幕或时间".to_string())?;
        let span = (group_end - group_start) as f64;
        if span <= 0.0 {
            return Err("无效字幕或时间".into());
        }
        let mut parts = Vec::new();
        for cue in &selected {
            if cue.get("members").is_some_and(is_truthy) {
                parts.extend(split_cue(cue)?);
            } else {
                parts.push(cue.clone());
            }
        }
        let mut all_lines = Vec::new();
        let mut members = Vec::with_capacity(parts.len());
        for part in parts {
            let mut info = part
                .as_object()
                .cloned()
                .ok_or_else(|| "无效字幕或时间".to_string())?;
            let lines = info
                .remove("lines")
                .and_then(|value| value.as_array().cloned())
                .ok_or_else(|| "缺少歌词".to_string())?;
            let part_start = info
                .remove("start")
                .and_then(|value| safe_i64(&value))
                .ok_or_else(|| "无效字幕或时间".to_string())?;
            let part_end = info
                .remove("end")
                .and_then(|value| safe_i64(&value))
                .ok_or_else(|| "无效字幕或时间".to_string())?;
            info.remove("openEnd");
            info.remove("lrcUntil");
            info.insert("count".into(), Value::from(lines.len()));
            info.insert(
                "from".into(),
                finite_number((part_start - group_start) as f64 / span)?,
            );
            info.insert(
                "to".into(),
                finite_number((part_end - group_start) as f64 / span)?,
            );
            all_lines.extend(lines);
            members.push(Value::Object(info));
        }
        let mut grouped = Map::new();
        grouped.insert("type".into(), Value::String("lyric".into()));
        grouped.insert("start".into(), Value::from(group_start));
        grouped.insert("end".into(), Value::from(group_end));
        grouped.insert("lines".into(), Value::Array(all_lines));
        grouped.insert("members".into(), Value::Array(members));
        vec![Value::Object(grouped)]
    };

    let mut next = Vec::with_capacity(cues.len() - (last - first) + replacements.len());
    next.extend_from_slice(&cues[..first]);
    next.extend(replacements);
    next.extend_from_slice(&cues[last + 1..]);
    sort_cues(&mut next);
    *cues = next;
    Ok(())
}

fn apply_timeline_edit(cues: &mut Vec<Value>, action: &Value, op: &str) -> R<()> {
    if op == "insert" {
        let cue = action
            .get("cue")
            .ok_or_else(|| "无效字幕或时间".to_string())?;
        let (cue_type, start, end) = invalid_cue_shape(cue)?;
        if conflicts(cues, &cue_type, start, end, None) {
            return Err("标题页和空白页不能与其他内容重叠".into());
        }
        cues.push(cue.clone());
        sort_cues(cues);
        return Ok(());
    }

    let index = action
        .get("index")
        .and_then(safe_i64)
        .and_then(|v| usize::try_from(v).ok())
        .ok_or_else(|| "字幕序号越界".to_string())?;
    if index >= cues.len() {
        return Err("字幕序号越界".into());
    }
    if op == "remove" {
        cues.remove(index);
        return Ok(());
    }
    if op == "retime" {
        let start = action
            .get("start")
            .and_then(safe_i64)
            .filter(|v| *v >= 0)
            .ok_or_else(|| "无效字幕或时间".to_string())?;
        let end = action
            .get("end")
            .and_then(safe_i64)
            .filter(|v| *v > start)
            .ok_or_else(|| "无效字幕或时间".to_string())?;
        let mut next = cues[index]
            .as_object()
            .cloned()
            .ok_or_else(|| "无效字幕或时间".to_string())?;
        next.insert("start".into(), Value::from(start));
        next.insert("end".into(), Value::from(end));
        next.insert("openEnd".into(), Value::Bool(false));
        next.remove("lrcUntil");
        let cue_value = Value::Object(next);
        let (cue_type, _, _) = invalid_cue_shape(&cue_value)?;
        if conflicts(cues, &cue_type, start, end, Some(index)) {
            return Err("标题页和空白页不能与其他内容重叠".into());
        }
        cues[index] = cue_value;
        sort_cues(cues);
        return Ok(());
    }

    if op == "replace" {
        let cue = action
            .get("cue")
            .ok_or_else(|| "无效字幕或时间".to_string())?;
        let (cue_type, start, end) = invalid_cue_shape(cue)?;
        if conflicts(cues, &cue_type, start, end, Some(index)) {
            return Err("标题页和空白页不能与其他内容重叠".into());
        }
        cues[index] = cue.clone();
        sort_cues(cues);
        return Ok(());
    }
    Err("操作或参数无效".into())
}

fn draft_model(text: &str, mode: &str) -> Vec<String> {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut blocks: Vec<Vec<String>> = Vec::new();
    let mut block: Vec<String> = Vec::new();
    for raw in normalized.split('\n') {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            if !block.is_empty() {
                blocks.push(std::mem::take(&mut block));
            }
        } else {
            block.push(trimmed.to_string());
        }
    }
    if !block.is_empty() {
        blocks.push(block);
    }

    let step = if mode.contains('-') { 2 } else { 1 };
    let mut units = Vec::new();
    for block in blocks {
        for chunk in block.chunks(step) {
            units.push(chunk.join("\n"));
        }
    }
    units
}

#[derive(Clone)]
struct DraftGroup {
    first: usize,
    parts: Vec<String>,
}

fn editor_joins(editor: &Map<String, Value>) -> BTreeSet<usize> {
    let mut result = BTreeSet::new();
    if let Some(joins) = editor.get("joins").and_then(Value::as_array) {
        for join in joins {
            if let Some(index) = safe_i64(join).and_then(|v| usize::try_from(v).ok()) {
                result.insert(index);
            }
        }
    }
    result
}

fn build_groups(units: &[String], joins: &BTreeSet<usize>) -> Vec<DraftGroup> {
    let mut groups: Vec<DraftGroup> = Vec::new();
    for (index, unit) in units.iter().enumerate() {
        if index == 0 || !joins.contains(&index) {
            groups.push(DraftGroup {
                first: index,
                parts: Vec::new(),
            });
        }
        if let Some(last) = groups.last_mut() {
            last.parts.push(unit.clone());
        }
    }
    groups
}

fn groups_value(groups: &[DraftGroup]) -> Value {
    Value::Array(
        groups
            .iter()
            .map(|group| json!({"first":group.first,"parts":group.parts}))
            .collect(),
    )
}

fn with_groups(editor: &mut Map<String, Value>, groups: &[DraftGroup]) {
    let mut joins = Vec::new();
    let mut index = 0_usize;
    for group in groups {
        for offset in 1..group.parts.len() {
            joins.push(Value::from(index + offset));
        }
        index += group.parts.len();
    }
    editor.insert("joins".into(), Value::Array(joins));
}

fn serialize_draft(groups: &[DraftGroup], mode: &str) -> String {
    let parts: Vec<&str> = groups
        .iter()
        .flat_map(|group| group.parts.iter().map(String::as_str))
        .collect();
    let separator = if mode.contains('-') { "\n\n" } else { "\n" };
    parts.join(separator)
}

fn draft_lines(group: &DraftGroup, mode: &str) -> Value {
    let mut lines = Vec::new();
    for part in &group.parts {
        if let Some(entries) = pairs(part, mode).as_array() {
            lines.extend(entries.iter().cloned());
        }
    }
    Value::Array(lines)
}

fn action_index(action: &Value, key: &str, default: usize) -> R<usize> {
    match action.get(key) {
        Some(value) => safe_i64(value)
            .and_then(|v| usize::try_from(v).ok())
            .ok_or_else(|| format!("无效参数 {key}")),
        None => Ok(default),
    }
}

fn edit_draft(
    editor: &Map<String, Value>,
    action: &Value,
    op: &str,
) -> R<(Map<String, Value>, Option<Value>)> {
    if op == "draft" {
        let mut next = editor.clone();
        next.insert(
            "draft".into(),
            action
                .get("text")
                .cloned()
                .unwrap_or_else(|| Value::String(String::new())),
        );
        next.insert("joins".into(), Value::Array(Vec::new()));
        return Ok((next, None));
    }

    let draft = editor.get("draft").and_then(Value::as_str).unwrap_or("");
    let mode = editor.get("mode").and_then(Value::as_str).unwrap_or("auto");
    let joins = editor_joins(editor);
    let units = draft_model(draft, mode);
    let groups = build_groups(&units, &joins);

    if op == "timeDraft" {
        let index = action_index(action, "index", 0)?;
        let start = action
            .get("start")
            .and_then(safe_i64)
            .filter(|v| *v >= 0)
            .ok_or_else(|| "无效参数 start".to_string())?;
        let end = action
            .get("end")
            .and_then(safe_i64)
            .filter(|v| *v >= 0)
            .ok_or_else(|| "无效参数 end".to_string())?;
        let group = groups
            .get(index)
            .cloned()
            .ok_or_else(|| "文稿序号越界".to_string())?;
        if (end as i128 - start as i128) < 50 {
            return Err("字幕至少需要 50 毫秒".into());
        }
        let remaining: Vec<DraftGroup> = groups
            .iter()
            .enumerate()
            .filter(|(i, _)| *i != index)
            .map(|(_, group)| group.clone())
            .collect();
        let mut next = editor.clone();
        next.insert(
            "draft".into(),
            Value::String(serialize_draft(&remaining, mode)),
        );
        with_groups(&mut next, &remaining);
        let cue = json!({
            "type": "lyric",
            "start": start,
            "end": end,
            "lines": draft_lines(&group, mode),
        });
        return Ok((next, Some(cue)));
    }

    let first = action_index(action, "first", 0)?;
    let last = action_index(action, "last", first)?;
    if groups.get(first).is_none() || last < first || last >= units.len() {
        return Err("请选择相邻的多行".into());
    }

    if op == "splitDraft" {
        if groups.get(last).is_none() {
            return Err("请选择相邻的多行".into());
        }
        let mut next_groups = Vec::new();
        for (group_index, group) in groups.iter().enumerate() {
            if group_index >= first && group_index <= last {
                for (part_index, part) in group.parts.iter().enumerate() {
                    next_groups.push(DraftGroup {
                        first: group.first + part_index,
                        parts: vec![part.clone()],
                    });
                }
            } else {
                next_groups.push(group.clone());
            }
        }
        let mut next = editor.clone();
        with_groups(&mut next, &next_groups);
        return Ok((next, None));
    }

    let to = last.min(groups.len() - 1);
    if to == first && last < groups.len() {
        return Ok((editor.clone(), None));
    }
    if to < first {
        return Err("请选择相邻的多行".into());
    }
    let mut next_groups: Vec<DraftGroup> = groups[..first].to_vec();
    let mut combined_parts = Vec::new();
    for group in &groups[first..=to] {
        combined_parts.extend(group.parts.iter().cloned());
    }
    next_groups.push(DraftGroup {
        first: groups[first].first,
        parts: combined_parts,
    });
    next_groups.extend_from_slice(&groups[to + 1..]);
    let mut next = editor.clone();
    with_groups(&mut next, &next_groups);
    Ok((next, None))
}

fn apply_one(current: &mut Value, action: &Value, op: &str) -> R<()> {
    let mut cues = current
        .get("cues")
        .and_then(Value::as_array)
        .cloned()
        .ok_or_else(|| "文档 cues 字段格式无效".to_string())?;
    let mut editor = current
        .get("editor")
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| "文档 editor 字段格式无效".to_string())?;

    match op {
        "draft" | "joinDraft" | "splitDraft" | "timeDraft" => {
            let (next_editor, cue) = edit_draft(&editor, action, op)?;
            editor = next_editor;
            if let Some(cue) = cue {
                let insert = json!({"op": "insert", "cue": cue});
                apply_timeline_edit(&mut cues, &insert, "insert")?;
            }
        }
        "group" | "split" | "shift" => timeline_edit(&mut cues, action, op)?,
        _ => apply_timeline_edit(&mut cues, action, op)?,
    }

    let object = current
        .as_object_mut()
        .ok_or_else(|| "文档格式无效".to_string())?;
    object.insert("cues".into(), Value::Array(cues));
    object.insert("editor".into(), Value::Object(editor));
    Ok(())
}

/// Apply an ordered operation batch atomically to a cloned document state.
///
/// `undo` and `redo` are intentionally not supported by this pure core.
pub fn transform<O: OperationList + ?Sized>(state: &Value, operations: &O) -> R<Value> {
    transform_with_options(state, operations, 0, false)
}

pub fn transform_with_options<O: OperationList + ?Sized>(
    state: &Value,
    operations: &O,
    duration: i64,
    allow_empty: bool,
) -> R<Value> {
    let batch = operations
        .operation_slice()
        .ok_or_else(|| "请提供非空操作数组".to_string())?;
    if batch.is_empty() {
        return Err("请提供非空操作数组".into());
    }
    if !state.is_object() {
        return Err("文档格式无效".into());
    }
    let mut current = state.clone();
    {
        let object = current.as_object_mut().unwrap();
        if !object.get("cues").is_some_and(Value::is_array) {
            if object.contains_key("cues") {
                return Err("文档 cues 字段格式无效".into());
            }
            object.insert("cues".into(), Value::Array(Vec::new()));
        }
        if !object.get("editor").is_some_and(Value::is_object) {
            if object.contains_key("editor") {
                return Err("文档 editor 字段格式无效".into());
            }
            object.insert("editor".into(), Value::Object(Map::new()));
        }
    }

    for (index, action) in batch.iter().enumerate() {
        let op =
            validate_operation(action).map_err(|error| format!("操作 {}：{error}", index + 1))?;
        apply_one(&mut current, action, &op)
            .map_err(|error| format!("操作 {}：{error}", index + 1))?;
        let cues = current.get("cues").unwrap();
        validate(cues, duration, true).map_err(|error| format!("操作 {}：{error}", index + 1))?;
    }

    let cues = current.get("cues").unwrap();
    validate(cues, duration, allow_empty)?;
    Ok(current)
}

/// Compatibility alias used by the stdio adapter: no history is recorded.
pub fn apply<O: OperationList + ?Sized>(state: &Value, operations: &O) -> R<Value> {
    transform(state, operations)
}

/// Build draft groups for read-only inspection and MCP responses.
pub fn groups(editor: &Value) -> Value {
    let Some(editor) = editor.as_object() else {
        return Value::Array(Vec::new());
    };
    let draft = editor.get("draft").and_then(Value::as_str).unwrap_or("");
    let mode = editor.get("mode").and_then(Value::as_str).unwrap_or("auto");
    let joins = editor_joins(editor);
    let units = draft_model(draft, mode);
    let grouped = build_groups(&units, &joins);
    groups_value(&grouped)
}
