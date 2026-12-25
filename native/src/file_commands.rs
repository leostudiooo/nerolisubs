//! Offline file batch API for NeroliSubs.
//!
//! State source: the input file on disk. Every command reads the input into an
//! in-memory document, uses the shared format/archive adapters
//! (`crate::formats`, `crate::archive`) and pure operation core (`crate::edit`),
//! and optionally writes a new output file through a temporary file followed by
//! an atomic rename.
//!
//! This module never connects to a GUI session, never enters GUI history,
//! never changes GUI saved state, and has no undo or redo history. `undo` and
//! `redo` operations are rejected before the pure core is called.

use crate::R;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

pub const MAX_OPERATIONS: usize = 100;

const MODES: [&str; 5] = ["auto", "zh", "en", "en-zh", "zh-en"];
const LAYOUTS: [&str; 3] = ["portrait", "landscape", "led"];
const SOURCE_VARIANTS: [&str; 7] = ["auto", "sc", "tc", "hc", "hk", "jp", "kr"];
const FONT_VARIANTS: [&str; 4] = ["sc", "tc", "hc", "hk"];
const INPUT_FORMATS: [&str; 7] = ["nsubs", "json", "srt", "vtt", "lrc", "ass", "ssa"];
const CONVERT_OUTPUT_FORMATS: [&str; 5] = ["nsubs", "json", "srt", "vtt", "lrc"];

// ---------------------------------------------------------------------------
// Public entry points
// ---------------------------------------------------------------------------

/// Dispatch one of the five file MCP tool names to the file batch API.
pub fn dispatch(name: &str, args: &Value) -> R<Value> {
    match name {
        "file_inspect_project" => inspect_project(args),
        "file_transform_project" => transform_project(args),
        "file_convert_subtitles" => convert_subtitles(args),
        "file_check_project" => check_project(args),
        "file_extract_asset" => extract_asset(args),
        _ => Err(format!(
            "UNKNOWN_TOOL: unknown file tool `{name}`; available tools: file_inspect_project, file_transform_project, file_convert_subtitles, file_check_project, file_extract_asset"
        )),
    }
}

/// Alias matching the MCP tool name for direct library callers.
pub fn file_inspect_project(args: &Value) -> R<Value> {
    inspect_project(args)
}

/// Alias matching the MCP tool name for direct library callers.
pub fn file_transform_project(args: &Value) -> R<Value> {
    transform_project(args)
}

/// Alias matching the MCP tool name for direct library callers.
pub fn file_convert_subtitles(args: &Value) -> R<Value> {
    convert_subtitles(args)
}

/// Alias matching the MCP tool name for direct library callers.
pub fn file_check_project(args: &Value) -> R<Value> {
    check_project(args)
}

/// Alias matching the MCP tool name for direct library callers.
pub fn file_extract_asset(args: &Value) -> R<Value> {
    extract_asset(args)
}

/// Optional command-line helper for local use: `file <tool> <json-args>`.
pub fn run(args: &[String]) -> R<String> {
    let mut rest = args;
    if rest.first().map(String::as_str) == Some("file") {
        rest = &rest[1..];
    }
    let tool = rest
        .first()
        .ok_or_else(|| short_error("USAGE", "file <tool> <json-arguments>"))?;
    if rest.len() > 2 {
        return Err(short_error("USAGE", "file <tool> <json-arguments>"));
    }
    let raw = rest.get(1).map(String::as_str).unwrap_or("{}");
    let parsed: Value = serde_json::from_str(raw)
        .map_err(|e| short_error("INVALID_ARGUMENTS", format!("invalid JSON arguments: {e}")))?;
    dispatch(tool, &parsed).map(|value| value.to_string())
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

fn short_error(code: &str, message: impl AsRef<str>) -> String {
    format!("{code}: {}", message.as_ref())
}

fn as_object<'a>(args: &'a Value, tool: &str) -> R<&'a Map<String, Value>> {
    args.as_object().ok_or_else(|| {
        short_error(
            "INVALID_ARGUMENTS",
            format!("{tool} arguments must be a JSON object"),
        )
    })
}

fn reject_unknown(obj: &Map<String, Value>, allowed: &[&str], tool: &str) -> R<()> {
    for key in obj.keys() {
        if !allowed.contains(&key.as_str()) {
            return Err(short_error(
                "INVALID_ARGUMENTS",
                format!("unknown parameter `{key}` for {tool}"),
            ));
        }
    }
    Ok(())
}

fn req_string(obj: &Map<String, Value>, key: &str) -> R<String> {
    match obj.get(key) {
        Some(Value::String(text)) if !text.trim().is_empty() => Ok(text.clone()),
        Some(Value::String(_)) => Err(short_error(
            "INVALID_ARGUMENTS",
            format!("`{key}` must not be empty"),
        )),
        Some(_) => Err(short_error(
            "INVALID_ARGUMENTS",
            format!("`{key}` must be a string"),
        )),
        None => Err(short_error(
            "INVALID_ARGUMENTS",
            format!("missing required parameter `{key}`"),
        )),
    }
}

fn opt_string(obj: &Map<String, Value>, key: &str) -> R<Option<String>> {
    match obj.get(key) {
        None => Ok(None),
        Some(Value::String(text)) if !text.trim().is_empty() => Ok(Some(text.clone())),
        Some(Value::String(_)) => Err(short_error(
            "INVALID_ARGUMENTS",
            format!("`{key}` must not be empty"),
        )),
        Some(_) => Err(short_error(
            "INVALID_ARGUMENTS",
            format!("`{key}` must be a string"),
        )),
    }
}

fn opt_bool(obj: &Map<String, Value>, key: &str) -> R<bool> {
    match obj.get(key) {
        None => Ok(false),
        Some(Value::Bool(value)) => Ok(*value),
        Some(_) => Err(short_error(
            "INVALID_ARGUMENTS",
            format!("`{key}` must be a boolean; pass true explicitly to enable it"),
        )),
    }
}

fn opt_enum(obj: &Map<String, Value>, key: &str, allowed: &[&str]) -> R<Option<String>> {
    let Some(value) = opt_string(obj, key)? else {
        return Ok(None);
    };
    if !allowed.contains(&value.as_str()) {
        return Err(short_error(
            "INVALID_ARGUMENTS",
            format!("`{key}` must be one of {}", allowed.join(", ")),
        ));
    }
    Ok(Some(value))
}

fn opt_limit_ms(obj: &Map<String, Value>) -> R<Option<i64>> {
    let Some(value) = obj.get("limit") else {
        return Ok(None);
    };
    let number = value
        .as_f64()
        .filter(|n| n.is_finite() && *n >= 0.1 && *n <= 60.0)
        .ok_or_else(|| {
            short_error(
                "INVALID_ARGUMENTS",
                "`limit` must be a number of seconds between 0.1 and 60",
            )
        })?;
    Ok(Some((number * 1000.0).round() as i64))
}

fn opt_duration_ms(obj: &Map<String, Value>) -> R<i64> {
    let Some(value) = obj.get("duration") else {
        return Ok(0);
    };
    let number = value
        .as_f64()
        .filter(|n| n.is_finite() && *n >= 0.0)
        .ok_or_else(|| {
            short_error(
                "INVALID_ARGUMENTS",
                "`duration` must be a finite number of seconds greater than or equal to 0",
            )
        })?;
    Ok((number * 1000.0).round() as i64)
}

fn ext_of(path: &Path) -> String {
    path.extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn file_stem(path: &Path) -> String {
    path.file_stem()
        .and_then(|x| x.to_str())
        .map(str::to_string)
        .unwrap_or_else(|| "project".to_string())
}

fn seconds_to_json(seconds: f64) -> Value {
    if seconds.fract() == 0.0 {
        json!(seconds as i64)
    } else {
        json!(seconds)
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn base64_decoded_len(text: &str) -> usize {
    let trimmed = text.trim_end_matches('=');
    trimmed.len() * 6 / 8
}

// ---------------------------------------------------------------------------
// Paths, same-file detection, and atomic output
// ---------------------------------------------------------------------------

fn canonical_input(raw: &str) -> R<(PathBuf, String)> {
    let path = PathBuf::from(raw);
    let canonical = fs::canonicalize(&path).map_err(|e| {
        short_error(
            "INPUT_NOT_FOUND",
            format!("cannot open input file `{raw}`: {e}"),
        )
    })?;
    let metadata = fs::metadata(&canonical).map_err(|e| {
        short_error(
            "INPUT_READ_FAILED",
            format!("cannot read metadata for `{raw}`: {e}"),
        )
    })?;
    if !metadata.is_file() {
        return Err(short_error(
            "INPUT_NOT_FILE",
            format!("input path `{raw}` is not a regular file"),
        ));
    }
    let ext = ext_of(&canonical);
    if ext.is_empty() {
        return Err(short_error(
            "INPUT_INVALID",
            format!("input path `{raw}` has no file extension"),
        ));
    }
    Ok((canonical, ext))
}

fn lexical_absolute(raw: &str) -> R<PathBuf> {
    let raw_path = PathBuf::from(raw);
    let absolute = if raw_path.is_absolute() {
        raw_path
    } else {
        std::env::current_dir()
            .map_err(|e| {
                short_error(
                    "OUTPUT_INVALID",
                    format!("cannot resolve current directory: {e}"),
                )
            })?
            .join(raw_path)
    };
    let mut clean = PathBuf::new();
    for component in absolute.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                clean.pop();
            }
            other => clean.push(other.as_os_str()),
        }
    }
    Ok(clean)
}

fn resolve_output_path(raw: &str) -> R<PathBuf> {
    if raw.trim().is_empty() {
        return Err(short_error(
            "INVALID_ARGUMENTS",
            "`output_path` must not be empty",
        ));
    }
    let clean = lexical_absolute(raw)?;
    let file_name = clean
        .file_name()
        .ok_or_else(|| {
            short_error(
                "OUTPUT_INVALID",
                format!("output path `{raw}` does not name a file"),
            )
        })?
        .to_os_string();
    let parent = clean.parent().ok_or_else(|| {
        short_error(
            "OUTPUT_INVALID",
            format!("output path `{raw}` has no parent directory"),
        )
    })?;
    let parent_meta = fs::metadata(parent).map_err(|_| {
        short_error(
            "OUTPUT_DIRECTORY_NOT_FOUND",
            format!("output directory `{}` does not exist", parent.display()),
        )
    })?;
    if !parent_meta.is_dir() {
        return Err(short_error(
            "OUTPUT_DIRECTORY_NOT_FOUND",
            format!("output parent `{}` is not a directory", parent.display()),
        ));
    }
    let parent_canonical = fs::canonicalize(parent).map_err(|e| {
        short_error(
            "OUTPUT_DIRECTORY_NOT_FOUND",
            format!(
                "cannot resolve output directory `{}`: {e}",
                parent.display()
            ),
        )
    })?;
    Ok(parent_canonical.join(file_name))
}

fn same_file(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    if let (Ok(ca), Ok(cb)) = (fs::canonicalize(a), fs::canonicalize(b)) {
        if ca == cb {
            return true;
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if let (Ok(ma), Ok(mb)) = (fs::metadata(a), fs::metadata(b)) {
            if ma.dev() == mb.dev() && ma.ino() == mb.ino() {
                return true;
            }
        }
    }
    false
}

fn path_exists_no_follow(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

enum OutputPlan {
    ReadOnly,
    Write {
        target: PathBuf,
        in_place: bool,
        existed: bool,
    },
}

fn plan_output(
    input: &Path,
    output: Option<String>,
    in_place: bool,
    overwrite: bool,
    allowed_exts: Option<&[&str]>,
) -> R<OutputPlan> {
    let check_ext = |path: &Path| -> R<()> {
        if let Some(allowed) = allowed_exts {
            let ext = ext_of(path);
            if !allowed.contains(&ext.as_str()) {
                return Err(short_error(
                    "INVALID_OUTPUT_EXTENSION",
                    format!(
                        "output extension `.{ext}` is not allowed; expected one of {}",
                        allowed.join(", ")
                    ),
                ));
            }
        }
        Ok(())
    };

    match output {
        None => {
            if in_place {
                check_ext(input)?;
                Ok(OutputPlan::Write {
                    target: input.to_path_buf(),
                    in_place: true,
                    existed: true,
                })
            } else {
                Ok(OutputPlan::ReadOnly)
            }
        }
        Some(raw) => {
            let target = resolve_output_path(&raw)?;
            let metadata = fs::symlink_metadata(&target);
            let existed = metadata.is_ok();
            if let Ok(meta) = &metadata {
                if meta.is_dir() {
                    return Err(short_error(
                        "OUTPUT_IS_DIRECTORY",
                        format!("output path `{}` is a directory", target.display()),
                    ));
                }
            }
            if same_file(input, &target) {
                if !in_place {
                    return Err(short_error(
                        "INPUT_OVERWRITE_FORBIDDEN",
                        format!(
                            "output_path `{}` resolves to input_path; the input file is never modified unless in_place is explicitly true",
                            target.display()
                        ),
                    ));
                }
                check_ext(input)?;
                Ok(OutputPlan::Write {
                    target: input.to_path_buf(),
                    in_place: true,
                    existed: true,
                })
            } else {
                if in_place {
                    return Err(short_error(
                        "IN_PLACE_CONFLICT",
                        "in_place=true requires output_path to be omitted or to resolve to input_path",
                    ));
                }
                if existed && !overwrite {
                    return Err(short_error(
                        "OUTPUT_EXISTS",
                        format!(
                            "output_path `{}` already exists; pass overwrite=true explicitly to replace it",
                            target.display()
                        ),
                    ));
                }
                check_ext(&target)?;
                Ok(OutputPlan::Write {
                    target,
                    in_place: false,
                    existed,
                })
            }
        }
    }
}

/// Write all bytes to a temporary file in the target directory, flush and sync
/// it, then atomically persist it to `target`. On any failure the temporary
/// file is removed and `target` is left untouched.
fn atomic_write(
    target: &Path,
    bytes: &[u8],
    replace_existing: bool,
    preserve_perms_from: Option<&Path>,
) -> R<usize> {
    let parent = target.parent().ok_or_else(|| {
        short_error(
            "OUTPUT_INVALID",
            format!("output path `{}` has no parent directory", target.display()),
        )
    })?;
    let existing_meta = fs::metadata(target).ok().filter(|m| m.is_file());
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| {
        short_error(
            "OUTPUT_WRITE_FAILED",
            format!(
                "cannot create temporary file in `{}`: {e}",
                parent.display()
            ),
        )
    })?;
    temp.as_file_mut().write_all(bytes).map_err(|e| {
        short_error(
            "OUTPUT_WRITE_FAILED",
            format!(
                "cannot write temporary output for `{}`: {e}",
                target.display()
            ),
        )
    })?;
    temp.as_file_mut().flush().map_err(|e| {
        short_error(
            "OUTPUT_WRITE_FAILED",
            format!(
                "cannot flush temporary output for `{}`: {e}",
                target.display()
            ),
        )
    })?;
    temp.as_file().sync_all().map_err(|e| {
        short_error(
            "OUTPUT_WRITE_FAILED",
            format!(
                "cannot sync temporary output for `{}`: {e}",
                target.display()
            ),
        )
    })?;
    let perms_source = existing_meta.as_ref().map(|m| m.permissions()).or_else(|| {
        preserve_perms_from
            .and_then(|p| fs::metadata(p).ok())
            .map(|m| m.permissions())
    });
    if let Some(perms) = perms_source {
        let _ = fs::set_permissions(temp.path(), perms);
    } else {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(temp.path(), fs::Permissions::from_mode(0o644));
        }
    }
    if replace_existing {
        temp.persist(target).map_err(|e| {
            short_error(
                "OUTPUT_WRITE_FAILED",
                format!(
                    "cannot atomically replace `{}`: {}",
                    target.display(),
                    e.error
                ),
            )
        })?;
    } else {
        if let Err(err) = temp.persist_noclobber(target) {
            let kind = err.error.kind();
            let message = err.error.to_string();
            drop(err);
            if kind == std::io::ErrorKind::AlreadyExists {
                return Err(short_error(
                    "OUTPUT_EXISTS",
                    format!(
                        "output_path `{}` already exists; pass overwrite=true explicitly to replace it",
                        target.display()
                    ),
                ));
            }
            return Err(short_error(
                "OUTPUT_WRITE_FAILED",
                format!("cannot atomically create `{}`: {message}", target.display()),
            ));
        }
    }
    if let Ok(dir) = fs::File::open(parent) {
        let _ = dir.sync_all();
    }
    Ok(bytes.len())
}

// ---------------------------------------------------------------------------
// Shared document formats, archive, and timeline core adapters
// ---------------------------------------------------------------------------

struct Document {
    meta: Map<String, Value>,
    cues: Vec<Value>,
}

fn parse_document_text(
    text: &str,
    kind: &str,
    mode: &str,
    limit_ms: i64,
    total_ms: i64,
) -> R<Document> {
    let parsed = crate::formats::parse_with_options(text, kind, mode, limit_ms, total_ms)?;
    let meta = parsed
        .get("meta")
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| short_error("INTERNAL_ERROR", "format parser returned no meta object"))?;
    let cues = parsed
        .get("cues")
        .and_then(Value::as_array)
        .cloned()
        .ok_or_else(|| short_error("INTERNAL_ERROR", "format parser returned no cues array"))?;
    Ok(Document { meta, cues })
}

fn read_document(path: &Path, kind: &str, mode: &str, limit_ms: i64, total_ms: i64) -> R<Document> {
    if kind == "nsubs" {
        let bytes = fs::read(path)
            .map_err(|e| short_error("INPUT_READ_FAILED", format!("cannot read input: {e}")))?;
        let project = crate::archive::unpack(&bytes)?;
        let text = serde_json::to_string(&project)
            .map_err(|e| short_error("INTERNAL_ERROR", e.to_string()))?;
        parse_document_text(&text, "json", mode, limit_ms, total_ms)
    } else {
        let bytes = fs::read(path)
            .map_err(|e| short_error("INPUT_READ_FAILED", format!("cannot read input: {e}")))?;
        let text = String::from_utf8(bytes).map_err(|_| {
            short_error(
                "INVALID_INPUT_ENCODING",
                "input file is not valid UTF-8 text",
            )
        })?;
        parse_document_text(&text, kind, mode, limit_ms, total_ms)
    }
}

fn load_raw_project(path: &Path, kind: &str) -> R<Value> {
    match kind {
        "nsubs" => {
            let bytes = fs::read(path)
                .map_err(|e| short_error("INPUT_READ_FAILED", format!("cannot read input: {e}")))?;
            crate::archive::unpack(&bytes)
        }
        "json" => {
            let bytes = fs::read(path)
                .map_err(|e| short_error("INPUT_READ_FAILED", format!("cannot read input: {e}")))?;
            let text = String::from_utf8(bytes)
                .map_err(|_| short_error("INVALID_PROJECT_JSON", "input is not valid UTF-8"))?;
            let value: Value = serde_json::from_str(&text)
                .map_err(|e| short_error("INVALID_PROJECT_JSON", e.to_string()))?;
            if !value.is_object() {
                return Err(short_error(
                    "INVALID_PROJECT_JSON",
                    "project root must be a JSON object",
                ));
            }
            Ok(value)
        }
        _ => Err(short_error(
            "UNSUPPORTED_INPUT_FORMAT",
            format!("expected a .json or .nsubs project file, got `.{kind}`"),
        )),
    }
}

fn serialize_project_text(cues: &[Value], meta: &Map<String, Value>, total_ms: i64) -> R<String> {
    let cue_value = Value::Array(cues.to_vec());
    let meta_value = Value::Object(meta.clone());
    crate::formats::serialize(&cue_value, "json", &meta_value, total_ms)
}

fn build_project_value(cues: &[Value], meta: &Map<String, Value>, total_ms: i64) -> R<Value> {
    let text = serialize_project_text(cues, meta, total_ms)?;
    serde_json::from_str(&text).map_err(|e| {
        short_error(
            "INTERNAL_ERROR",
            format!("serialized project is invalid JSON: {e}"),
        )
    })
}

fn parse_data_uri(data: &str) -> R<(&'static str, String)> {
    let Some(comma) = data.find(',') else {
        return Err("无效背景图片".to_string());
    };
    let prefix = data[..comma].to_ascii_lowercase();
    if !prefix.starts_with("data:image/") || !prefix.ends_with(";base64") {
        return Err("无效背景图片".to_string());
    }
    let mime_part = &prefix["data:image/".len()..prefix.len() - ";base64".len()];
    let mime = match mime_part {
        "png" => "png",
        "jpeg" => "jpeg",
        "webp" => "webp",
        _ => return Err("无效背景图片".to_string()),
    };
    let payload = data[comma + 1..].to_string();
    if payload.is_empty() {
        return Err("无效背景图片".to_string());
    }
    Ok((mime, payload))
}

fn data_uri_mime(data: &str) -> Option<String> {
    parse_data_uri(data).ok().map(|(mime, _)| mime.to_string())
}

fn ensure_editor_defaults(editor: &mut Map<String, Value>) {
    if !editor.get("draft").is_some_and(Value::is_string) {
        editor.insert("draft".to_string(), json!(""));
    }
    if !editor.get("joins").is_some_and(Value::is_array) {
        editor.insert("joins".to_string(), json!([]));
    }
    if !editor.get("mode").is_some_and(Value::is_string) {
        editor.insert("mode".to_string(), json!("auto"));
    }
    if !editor.get("limit").is_some_and(Value::is_number) {
        editor.insert("limit".to_string(), json!(5));
    }
}

fn editor_groups_count(editor: &Value) -> usize {
    crate::edit::groups(editor).as_array().map_or(0, Vec::len)
}

fn diff_summary(before: &Value, after: &Value) -> Value {
    let before_items = before.as_array().map(Vec::as_slice).unwrap_or(&[]);
    let after_items = after.as_array().map(Vec::as_slice).unwrap_or(&[]);
    let length = before_items.len().max(after_items.len());
    let mut count = 0usize;
    let mut samples = Vec::new();
    for index in 0..length {
        let left = before_items.get(index).unwrap_or(&Value::Null);
        let right = after_items.get(index).unwrap_or(&Value::Null);
        if left != right {
            count += 1;
            if samples.len() < 8 {
                samples.push(json!({"index": index, "before": left, "after": right}));
            }
        }
    }
    json!({"count": count, "samples": samples})
}

fn redact_heavy(project: &mut Value) {
    let Some(object) = project.as_object_mut() else {
        return;
    };
    object.remove("audioBase64");
    if let Some(background) = object.get_mut("background").and_then(Value::as_object_mut) {
        background.remove("data");
    }
}

fn validate_history_ops(operations: &Value) -> R<usize> {
    let list = operations.as_array().ok_or_else(|| {
        short_error(
            "INVALID_ARGUMENTS",
            "`operations` must be a non-empty array of operation objects",
        )
    })?;
    if list.is_empty() {
        return Err(short_error(
            "INVALID_ARGUMENTS",
            "`operations` must contain at least one operation",
        ));
    }
    if list.len() > MAX_OPERATIONS {
        return Err(short_error(
            "INVALID_ARGUMENTS",
            format!("`operations` may contain at most {MAX_OPERATIONS} operations"),
        ));
    }
    for (index, action) in list.iter().enumerate() {
        let Some(object) = action.as_object() else {
            return Err(short_error(
                "INVALID_ARGUMENTS",
                format!("operation {} must be an object", index + 1),
            ));
        };
        let Some(op) = object.get("op").and_then(Value::as_str) else {
            return Err(short_error(
                "INVALID_ARGUMENTS",
                format!("operation {} is missing a string `op`", index + 1),
            ));
        };
        if op == "undo" || op == "redo" {
            return Err(short_error(
                "UNSUPPORTED_OPERATION",
                format!(
                    "operation {} uses `{op}`, which is invalid in file operations; file tools have no undo/redo history",
                    index + 1
                ),
            ));
        }
    }
    Ok(list.len())
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

/// `file_inspect_project` — read-only project summary.
pub fn inspect_project(args: &Value) -> R<Value> {
    const TOOL: &str = "file_inspect_project";
    let obj = as_object(args, TOOL)?;
    reject_unknown(obj, &["input_path"], TOOL)?;
    let input_raw = req_string(obj, "input_path")?;
    let (path, kind) = canonical_input(&input_raw)?;
    if !matches!(kind.as_str(), "json" | "nsubs") {
        return Err(short_error(
            "UNSUPPORTED_INPUT_FORMAT",
            "file_inspect_project expects a .json or .nsubs project file",
        ));
    }
    let bytes = fs::read(&path)
        .map_err(|e| short_error("INPUT_READ_FAILED", format!("cannot read input: {e}")))?;
    let project = if kind == "nsubs" {
        crate::archive::unpack(&bytes)?
    } else {
        let text = std::str::from_utf8(&bytes)
            .map_err(|_| short_error("INVALID_PROJECT_JSON", "input is not valid UTF-8"))?;
        let value: Value = serde_json::from_str(text)
            .map_err(|e| short_error("INVALID_PROJECT_JSON", e.to_string()))?;
        if !value.is_object() {
            return Err(short_error(
                "INVALID_PROJECT_JSON",
                "project root must be a JSON object",
            ));
        }
        value
    };
    let root = project.as_object().unwrap();
    let mut editor = root
        .get("editor")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    ensure_editor_defaults(&mut editor);
    let parse_mode = editor
        .get("mode")
        .and_then(Value::as_str)
        .unwrap_or("auto")
        .to_string();
    let parse_limit = editor
        .get("limit")
        .and_then(Value::as_f64)
        .map(|n| (n * 1000.0).round() as i64)
        .unwrap_or(5000);
    let project_text = serde_json::to_string(&project)
        .map_err(|e| short_error("INTERNAL_ERROR", e.to_string()))?;
    let document = parse_document_text(&project_text, "json", &parse_mode, parse_limit, 0)?;
    let cues = document.cues;
    let groups = editor_groups_count(&Value::Object(editor.clone()));
    let audio_base64 = root
        .get("audioBase64")
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_string);
    let background_data = root
        .get("background")
        .and_then(|bg| bg.get("data"))
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_string);

    let mut redacted = root.clone();
    redacted.remove("slides");
    redacted.remove("audioBase64");
    if let Some(settings) = redacted
        .get_mut("background")
        .and_then(Value::as_object_mut)
    {
        settings.remove("data");
    }
    redacted.insert("editor".to_string(), Value::Object(editor.clone()));

    let summary = json!({
        "title": redacted.get("title").cloned().unwrap_or(Value::Null),
        "layout": redacted.get("layout").cloned().unwrap_or(json!("portrait")),
        "sourceVariant": redacted.get("sourceVariant").cloned().unwrap_or(json!("auto")),
        "fontVariant": redacted.get("fontVariant").cloned().unwrap_or(json!("sc")),
        "cues": cues.len(),
        "groups": groups,
        "editorMode": editor.get("mode").cloned().unwrap_or(json!("auto")),
        "editorLimit": editor.get("limit").cloned().unwrap_or(json!(5)),
        "hasAudio": audio_base64.is_some(),
        "hasBackground": background_data.is_some(),
        "quality": redacted.get("quality").cloned().unwrap_or(Value::Null),
    });

    Ok(json!({
        "ok": true,
        "tool": TOOL,
        "state_source": "input_file",
        "input_path": path.display().to_string(),
        "format": kind,
        "bytes": bytes.len(),
        "sha256": sha256_hex(&bytes),
        "meta": Value::Object(redacted),
        "summary": summary,
        "cues": cues.len(),
        "groups": groups,
        "assets": {
            "audio": audio_base64.is_some(),
            "audioType": root.get("audioType").cloned().unwrap_or(Value::Null),
            "audioBytes": audio_base64.as_deref().map(base64_decoded_len).unwrap_or(0),
            "background": background_data.is_some(),
            "backgroundMime": background_data.as_deref().and_then(data_uri_mime),
        },
        "read_only": true,
        "written": false,
        "output_path": Value::Null,
        "input_modified": false,
        "gui_session": false,
        "gui_history": false,
        "gui_saved_state_changed": false,
        "undo_supported": false,
        "redo_supported": false,
        "message": "Read-only inspection of the input file on disk. No GUI session, GUI history, save state, undo, or redo is involved."
    }))
}

/// `file_transform_project` — apply one ordered operation batch atomically.
pub fn transform_project(args: &Value) -> R<Value> {
    const TOOL: &str = "file_transform_project";
    let obj = as_object(args, TOOL)?;
    reject_unknown(
        obj,
        &[
            "input_path",
            "output_path",
            "operations",
            "in_place",
            "overwrite",
            "mode",
            "limit",
            "duration",
            "layout",
            "sourceVariant",
            "fontVariant",
            "title",
        ],
        TOOL,
    )?;
    let input_raw = req_string(obj, "input_path")?;
    let output_raw = opt_string(obj, "output_path")?;
    let in_place = opt_bool(obj, "in_place")?;
    let overwrite = opt_bool(obj, "overwrite")?;
    let operations = obj.get("operations").ok_or_else(|| {
        short_error(
            "INVALID_ARGUMENTS",
            "missing required parameter `operations`",
        )
    })?;
    let operation_count = validate_history_ops(operations)?;

    let mode_override = opt_enum(obj, "mode", &MODES)?;
    let limit_override = opt_limit_ms(obj)?;
    let duration_ms = opt_duration_ms(obj)?;
    let layout_override = opt_enum(obj, "layout", &LAYOUTS)?;
    let source_override = opt_enum(obj, "sourceVariant", &SOURCE_VARIANTS)?;
    let font_override = opt_enum(obj, "fontVariant", &FONT_VARIANTS)?;
    let title_override = opt_string(obj, "title")?;

    let (input_path, kind) = canonical_input(&input_raw)?;
    if !INPUT_FORMATS.contains(&kind.as_str()) {
        return Err(short_error(
            "UNSUPPORTED_INPUT_FORMAT",
            format!(
                "unsupported input format `.{kind}`; expected one of {}",
                INPUT_FORMATS.join(", ")
            ),
        ));
    }
    let plan = plan_output(
        &input_path,
        output_raw,
        in_place,
        overwrite,
        Some(&["json", "nsubs"]),
    )?;

    let parse_mode = mode_override.clone().unwrap_or_else(|| "auto".to_string());
    let parse_limit = limit_override.unwrap_or(5000);
    let document = read_document(&input_path, &kind, &parse_mode, parse_limit, duration_ms)?;

    let mut meta = document.meta;
    let cues = document.cues;
    let mut editor = match meta.get("editor").cloned() {
        Some(Value::Object(map)) => map,
        _ => Map::new(),
    };
    ensure_editor_defaults(&mut editor);

    meta.insert("nerolisubs".to_string(), json!(1));
    let title = title_override.unwrap_or_else(|| {
        meta.get("title")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| file_stem(&input_path))
    });
    meta.insert("title".to_string(), json!(title));
    let layout = layout_override.unwrap_or_else(|| {
        meta.get("layout")
            .and_then(Value::as_str)
            .unwrap_or("portrait")
            .to_string()
    });
    if !LAYOUTS.contains(&layout.as_str()) {
        return Err(short_error("INVALID_ARGUMENTS", "无效版式"));
    }
    meta.insert("layout".to_string(), json!(layout));
    let source_variant = source_override.unwrap_or_else(|| {
        meta.get("sourceVariant")
            .and_then(Value::as_str)
            .unwrap_or("auto")
            .to_string()
    });
    if !SOURCE_VARIANTS.contains(&source_variant.as_str()) {
        return Err(short_error("INVALID_ARGUMENTS", "无效字形"));
    }
    meta.insert("sourceVariant".to_string(), json!(source_variant));
    let font_variant = font_override.unwrap_or_else(|| {
        meta.get("fontVariant")
            .and_then(Value::as_str)
            .unwrap_or("sc")
            .to_string()
    });
    if !FONT_VARIANTS.contains(&font_variant.as_str()) {
        return Err(short_error("INVALID_ARGUMENTS", "无效字形"));
    }
    meta.insert("fontVariant".to_string(), json!(font_variant));

    if let Some(mode) = mode_override {
        editor.insert("mode".to_string(), json!(mode));
    } else if let Some(existing) = editor.get("mode").and_then(Value::as_str) {
        if !MODES.contains(&existing) {
            return Err(short_error("INVALID_ARGUMENTS", "无效文稿模式"));
        }
    }
    if let Some(limit) = limit_override {
        editor.insert("limit".to_string(), seconds_to_json(limit as f64 / 1000.0));
    }
    let editor_value = Value::Object(editor.clone());
    meta.insert("editor".to_string(), editor_value.clone());

    let before_cues = Value::Array(cues.clone());
    let before_groups = crate::edit::groups(&editor_value);
    let state = json!({
        "meta": Value::Object(meta.clone()),
        "cues": before_cues,
        "editor": editor_value,
    });
    let next = crate::edit::transform_with_options(&state, operations, duration_ms, true)
        .map_err(|e| format!("INVALID_OPERATION: {e}"))?;
    let next_cues = next
        .get("cues")
        .and_then(Value::as_array)
        .cloned()
        .ok_or_else(|| short_error("INTERNAL_ERROR", "operation core returned no cues array"))?;
    let mut next_editor = next
        .get("editor")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_else(|| editor.clone());
    ensure_editor_defaults(&mut next_editor);
    let next_editor_value = Value::Object(next_editor.clone());
    let mut next_meta = next
        .get("meta")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_else(|| meta.clone());
    next_meta.remove("slides");
    next_meta.insert("editor".to_string(), next_editor_value.clone());

    crate::edit::validate(&Value::Array(next_cues.clone()), duration_ms, true)
        .map_err(|e| format!("INVALID_TIMELINE: {e}"))?;
    let after_groups = crate::edit::groups(&next_editor_value);
    let cue_changes = diff_summary(
        &Value::Array(cues.clone()),
        &Value::Array(next_cues.clone()),
    );
    let draft_changes = diff_summary(&before_groups, &after_groups);

    let common = json!({
        "ok": true,
        "tool": TOOL,
        "state_source": "input_file",
        "input_path": input_path.display().to_string(),
        "applied_operations": operation_count,
        "cues_before": cues.len(),
        "cues_after": next_cues.len(),
        "groups_before": before_groups.as_array().map_or(0, Vec::len),
        "groups_after": after_groups.as_array().map_or(0, Vec::len),
        "changes": cue_changes,
        "draft_changes": draft_changes,
        "gui_session": false,
        "gui_history": false,
        "gui_saved_state_changed": false,
        "undo_supported": false,
        "redo_supported": false,
    });

    match plan {
        OutputPlan::ReadOnly => {
            let mut preview = build_project_value(&next_cues, &next_meta, duration_ms)?;
            redact_heavy(&mut preview);
            let mut out = common;
            let map = out.as_object_mut().unwrap();
            map.insert("mode".to_string(), json!("read_only"));
            map.insert("written".to_string(), json!(false));
            map.insert("output_path".to_string(), Value::Null);
            map.insert("input_modified".to_string(), json!(false));
            map.insert("preview".to_string(), preview);
            map.insert(
                "message".to_string(),
                json!("Read-only simulation; no file was written and the input file is unchanged."),
            );
            Ok(out)
        }
        OutputPlan::Write {
            target,
            in_place: write_in_place,
            existed,
        } => {
            let target_ext = ext_of(&target);
            let bytes = if target_ext == "nsubs" {
                let project = build_project_value(&next_cues, &next_meta, duration_ms)?;
                crate::archive::pack(&project).map_err(|e| short_error("OUTPUT_WRITE_FAILED", e))?
            } else {
                serialize_project_text(&next_cues, &next_meta, duration_ms)?.into_bytes()
            };
            let preserve = if write_in_place {
                Some(input_path.as_path())
            } else {
                None
            };
            let written = atomic_write(&target, &bytes, write_in_place || overwrite, preserve)?;
            let mut out = common;
            let map = out.as_object_mut().unwrap();
            map.insert(
                "mode".to_string(),
                json!(if write_in_place { "in_place" } else { "write" }),
            );
            map.insert("written".to_string(), json!(true));
            map.insert(
                "output_path".to_string(),
                json!(target.display().to_string()),
            );
            map.insert("output_format".to_string(), json!(target_ext));
            map.insert("bytes_written".to_string(), json!(written));
            map.insert("replaced".to_string(), json!(existed));
            map.insert("in_place".to_string(), json!(write_in_place));
            map.insert("input_modified".to_string(), json!(write_in_place));
            map.insert(
                "message".to_string(),
                json!("Wrote the transformed file atomically via temporary file and rename. No GUI session, GUI history, save state, undo, or redo is involved."),
            );
            Ok(out)
        }
    }
}

/// `file_convert_subtitles` — convert between project and subtitle formats.
pub fn convert_subtitles(args: &Value) -> R<Value> {
    const TOOL: &str = "file_convert_subtitles";
    let obj = as_object(args, TOOL)?;
    reject_unknown(
        obj,
        &[
            "input_path",
            "output_path",
            "in_place",
            "overwrite",
            "mode",
            "limit",
            "duration",
            "layout",
            "sourceVariant",
            "fontVariant",
            "title",
        ],
        TOOL,
    )?;
    let input_raw = req_string(obj, "input_path")?;
    let output_raw = opt_string(obj, "output_path")?;
    let in_place = opt_bool(obj, "in_place")?;
    let overwrite = opt_bool(obj, "overwrite")?;
    let mode_override = opt_enum(obj, "mode", &MODES)?;
    let limit_override = opt_limit_ms(obj)?;
    let duration_ms = opt_duration_ms(obj)?;
    let layout_override = opt_enum(obj, "layout", &LAYOUTS)?;
    let source_override = opt_enum(obj, "sourceVariant", &SOURCE_VARIANTS)?;
    let font_override = opt_enum(obj, "fontVariant", &FONT_VARIANTS)?;
    let title_override = opt_string(obj, "title")?;

    let (input_path, kind) = canonical_input(&input_raw)?;
    if !INPUT_FORMATS.contains(&kind.as_str()) {
        return Err(short_error(
            "UNSUPPORTED_INPUT_FORMAT",
            format!(
                "unsupported input format `.{kind}`; expected one of {}",
                INPUT_FORMATS.join(", ")
            ),
        ));
    }
    let plan = plan_output(
        &input_path,
        output_raw,
        in_place,
        overwrite,
        Some(&CONVERT_OUTPUT_FORMATS),
    )?;
    let target_ext = match &plan {
        OutputPlan::ReadOnly => "json".to_string(),
        OutputPlan::Write { target, .. } => ext_of(target),
    };
    if !CONVERT_OUTPUT_FORMATS.contains(&target_ext.as_str()) {
        return Err(short_error(
            "INVALID_OUTPUT_EXTENSION",
            format!(
                "cannot convert to `.{target_ext}`; expected one of {}",
                CONVERT_OUTPUT_FORMATS.join(", ")
            ),
        ));
    }

    let parse_mode = mode_override.clone().unwrap_or_else(|| "auto".to_string());
    let parse_limit = limit_override.unwrap_or(5000);
    let document = read_document(&input_path, &kind, &parse_mode, parse_limit, duration_ms)?;
    let mut meta = document.meta;
    let cues = document.cues;

    let title = title_override.unwrap_or_else(|| {
        meta.get("title")
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| file_stem(&input_path))
    });
    meta.insert("title".to_string(), json!(title));
    let layout = layout_override.unwrap_or_else(|| {
        meta.get("layout")
            .and_then(Value::as_str)
            .unwrap_or("portrait")
            .to_string()
    });
    if !LAYOUTS.contains(&layout.as_str()) {
        return Err(short_error("INVALID_ARGUMENTS", "无效版式"));
    }
    meta.insert("layout".to_string(), json!(layout));
    let source_variant = source_override.unwrap_or_else(|| {
        meta.get("sourceVariant")
            .and_then(Value::as_str)
            .unwrap_or("auto")
            .to_string()
    });
    if !SOURCE_VARIANTS.contains(&source_variant.as_str()) {
        return Err(short_error("INVALID_ARGUMENTS", "无效字形"));
    }
    meta.insert("sourceVariant".to_string(), json!(source_variant));
    let font_variant = font_override.unwrap_or_else(|| {
        meta.get("fontVariant")
            .and_then(Value::as_str)
            .unwrap_or("sc")
            .to_string()
    });
    if !FONT_VARIANTS.contains(&font_variant.as_str()) {
        return Err(short_error("INVALID_ARGUMENTS", "无效字形"));
    }
    meta.insert("fontVariant".to_string(), json!(font_variant));
    if !meta.get("audio").is_some_and(Value::is_string) {
        let title_text = meta
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("project");
        meta.insert("audio".to_string(), json!(format!("./{title_text}.wav")));
    }
    if !meta.get("output").is_some_and(Value::is_string) {
        let title_text = meta
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("project");
        meta.insert(
            "output".to_string(),
            json!(format!("./output/{title_text}.mp4")),
        );
    }

    let allow_empty = matches!(target_ext.as_str(), "json" | "nsubs");
    crate::edit::validate(&Value::Array(cues.clone()), duration_ms, allow_empty)
        .map_err(|e| format!("INVALID_TIMELINE: {e}"))?;

    enum Payload {
        Project(String),
        Archive(Vec<u8>),
        Text(String),
    }
    let payload = match target_ext.as_str() {
        "json" => Payload::Project(serialize_project_text(&cues, &meta, duration_ms)?),
        "nsubs" => {
            let project = build_project_value(&cues, &meta, duration_ms)?;
            Payload::Archive(
                crate::archive::pack(&project)
                    .map_err(|e| short_error("OUTPUT_WRITE_FAILED", e))?,
            )
        }
        other => Payload::Text(crate::formats::serialize(
            &Value::Array(cues.clone()),
            other,
            &Value::Object(meta.clone()),
            duration_ms,
        )?),
    };

    let common = json!({
        "ok": true,
        "tool": TOOL,
        "state_source": "input_file",
        "input_path": input_path.display().to_string(),
        "input_format": kind,
        "output_format": target_ext,
        "cues": cues.len(),
        "gui_session": false,
        "gui_history": false,
        "gui_saved_state_changed": false,
        "undo_supported": false,
        "redo_supported": false,
    });

    match plan {
        OutputPlan::ReadOnly => {
            let mut out = common;
            let map = out.as_object_mut().unwrap();
            map.insert("mode".to_string(), json!("read_only"));
            map.insert("written".to_string(), json!(false));
            map.insert("output_path".to_string(), Value::Null);
            map.insert("input_modified".to_string(), json!(false));
            match payload {
                Payload::Project(text) => {
                    let mut preview: Value = serde_json::from_str(&text).map_err(|e| {
                        short_error(
                            "INTERNAL_ERROR",
                            format!("serialized preview is invalid JSON: {e}"),
                        )
                    })?;
                    redact_heavy(&mut preview);
                    map.insert("preview".to_string(), preview);
                }
                Payload::Archive(bytes) => {
                    map.insert(
                        "preview".to_string(),
                        json!(format!("<nsubs archive, {} bytes>", bytes.len())),
                    );
                    map.insert("preview_bytes".to_string(), json!(bytes.len()));
                }
                Payload::Text(text) => {
                    map.insert("preview".to_string(), json!(text));
                }
            }
            map.insert(
                "message".to_string(),
                json!("Read-only conversion preview; no file was written and the input file is unchanged."),
            );
            Ok(out)
        }
        OutputPlan::Write {
            target,
            in_place: write_in_place,
            existed,
        } => {
            let bytes = match payload {
                Payload::Project(text) => text.into_bytes(),
                Payload::Archive(bytes) => bytes,
                Payload::Text(text) => text.into_bytes(),
            };
            let preserve = if write_in_place {
                Some(input_path.as_path())
            } else {
                None
            };
            let written = atomic_write(&target, &bytes, write_in_place || overwrite, preserve)?;
            let mut out = common;
            let map = out.as_object_mut().unwrap();
            map.insert(
                "mode".to_string(),
                json!(if write_in_place { "in_place" } else { "write" }),
            );
            map.insert("written".to_string(), json!(true));
            map.insert(
                "output_path".to_string(),
                json!(target.display().to_string()),
            );
            map.insert("bytes_written".to_string(), json!(written));
            map.insert("replaced".to_string(), json!(existed));
            map.insert("in_place".to_string(), json!(write_in_place));
            map.insert("input_modified".to_string(), json!(write_in_place));
            map.insert(
                "message".to_string(),
                json!("Wrote converted output atomically via temporary file and rename. No GUI session, GUI history, save state, undo, or redo is involved."),
            );
            Ok(out)
        }
    }
}

/// `file_check_project` — read-only timeline validation report.
pub fn check_project(args: &Value) -> R<Value> {
    const TOOL: &str = "file_check_project";
    let obj = as_object(args, TOOL)?;
    if obj.contains_key("output_path")
        || obj.contains_key("in_place")
        || obj.contains_key("overwrite")
    {
        return Err(short_error(
            "INVALID_ARGUMENTS",
            "file_check_project is read-only and does not accept output_path, in_place, or overwrite",
        ));
    }
    reject_unknown(obj, &["input_path", "mode", "limit", "duration"], TOOL)?;
    let input_raw = req_string(obj, "input_path")?;
    let mode = opt_enum(obj, "mode", &MODES)?.unwrap_or_else(|| "auto".to_string());
    let limit_ms = opt_limit_ms(obj)?.unwrap_or(5000);
    let duration_ms = opt_duration_ms(obj)?;
    let (input_path, kind) = canonical_input(&input_raw)?;
    if !INPUT_FORMATS.contains(&kind.as_str()) {
        return Err(short_error(
            "UNSUPPORTED_INPUT_FORMAT",
            format!(
                "unsupported input format `.{kind}`; expected one of {}",
                INPUT_FORMATS.join(", ")
            ),
        ));
    }
    let document = read_document(&input_path, &kind, &mode, limit_ms, duration_ms)?;
    let cues = document.cues;
    let cue_value = Value::Array(cues.clone());
    let checked = crate::edit::validate(&cue_value, duration_ms, false);
    let (valid, errors, stats) = match checked {
        Ok(report) => (true, Vec::<String>::new(), report),
        Err(message) => (false, vec![message], crate::edit::check(&cue_value)),
    };
    let count = stats
        .get("count")
        .and_then(Value::as_u64)
        .unwrap_or(cues.len() as u64);
    let overlaps = stats.get("overlaps").and_then(Value::as_u64).unwrap_or(0);
    let end = stats.get("end").cloned().unwrap_or_else(|| json!(0));
    let report = json!({
        "ok": valid,
        "valid": valid,
        "count": count,
        "overlaps": overlaps,
        "end": end,
        "duration": seconds_to_json(duration_ms as f64 / 1000.0),
        "errors": errors.clone(),
    });
    Ok(json!({
        "ok": valid,
        "tool": TOOL,
        "state_source": "input_file",
        "input_path": input_path.display().to_string(),
        "format": kind,
        "valid": valid,
        "report": report,
        "count": count,
        "overlaps": overlaps,
        "end": end,
        "errors": errors,
        "read_only": true,
        "written": false,
        "output_path": Value::Null,
        "input_modified": false,
        "gui_session": false,
        "gui_history": false,
        "gui_saved_state_changed": false,
        "undo_supported": false,
        "redo_supported": false,
        "message": "Read-only timeline check of the input file on disk. No GUI session, GUI history, save state, undo, or redo is involved.",
    }))
}

/// `file_extract_asset` — extract embedded audio or background bytes.
pub fn extract_asset(args: &Value) -> R<Value> {
    const TOOL: &str = "file_extract_asset";
    let obj = as_object(args, TOOL)?;
    if obj.contains_key("in_place") {
        return Err(short_error(
            "IN_PLACE_NOT_ALLOWED",
            "file_extract_asset never modifies input_path; in_place is not supported",
        ));
    }
    reject_unknown(
        obj,
        &["input_path", "output_path", "asset", "overwrite"],
        TOOL,
    )?;
    let input_raw = req_string(obj, "input_path")?;
    let output_raw = req_string(obj, "output_path")?;
    let overwrite = opt_bool(obj, "overwrite")?;
    let asset =
        opt_enum(obj, "asset", &["audio", "background"])?.unwrap_or_else(|| "audio".to_string());

    let (input_path, kind) = canonical_input(&input_raw)?;
    if !matches!(kind.as_str(), "json" | "nsubs") {
        return Err(short_error(
            "UNSUPPORTED_INPUT_FORMAT",
            "file_extract_asset expects a .json or .nsubs project file",
        ));
    }
    let target = resolve_output_path(&output_raw)?;
    if let Ok(meta) = fs::symlink_metadata(&target) {
        if meta.is_dir() {
            return Err(short_error(
                "OUTPUT_IS_DIRECTORY",
                format!("output path `{}` is a directory", target.display()),
            ));
        }
    }
    if same_file(&input_path, &target) {
        return Err(short_error(
            "INPUT_OVERWRITE_FORBIDDEN",
            "output_path resolves to input_path; asset extraction never modifies the project file",
        ));
    }
    let existed = path_exists_no_follow(&target);
    if existed && !overwrite {
        return Err(short_error(
            "OUTPUT_EXISTS",
            format!(
                "output_path `{}` already exists; pass overwrite=true explicitly to replace it",
                target.display()
            ),
        ));
    }

    let project = load_raw_project(&input_path, &kind)?;
    let root = project.as_object().unwrap();
    let bytes: Vec<u8> = if asset == "audio" {
        let encoded = root
            .get("audioBase64")
            .and_then(Value::as_str)
            .filter(|text| !text.trim().is_empty())
            .ok_or_else(|| short_error("ASSET_NOT_FOUND", "project has no embedded audio"))?;
        let decoded = BASE64
            .decode(encoded.as_bytes())
            .map_err(|_| short_error("INVALID_ASSET", "embedded audio is not valid base64"))?;
        if decoded.is_empty() {
            return Err(short_error(
                "ASSET_NOT_FOUND",
                "project has no embedded audio",
            ));
        }
        decoded
    } else {
        let data = root
            .get("background")
            .and_then(|bg| bg.get("data"))
            .and_then(Value::as_str)
            .filter(|text| !text.trim().is_empty())
            .ok_or_else(|| short_error("ASSET_NOT_FOUND", "project has no embedded background"))?;
        let (_, payload) = parse_data_uri(data).map_err(|_| {
            short_error(
                "INVALID_ASSET",
                "embedded background is not a valid image data URI",
            )
        })?;
        let decoded = BASE64
            .decode(payload.as_bytes())
            .map_err(|_| short_error("INVALID_ASSET", "embedded background is not valid base64"))?;
        if decoded.is_empty() {
            return Err(short_error(
                "ASSET_NOT_FOUND",
                "project has no embedded background",
            ));
        }
        decoded
    };

    let written = atomic_write(&target, &bytes, overwrite, None)?;
    Ok(json!({
        "ok": true,
        "tool": TOOL,
        "state_source": "input_file",
        "input_path": input_path.display().to_string(),
        "input_format": kind,
        "output_path": target.display().to_string(),
        "asset": asset,
        "written": true,
        "bytes_written": written,
        "replaced": existed,
        "input_modified": false,
        "gui_session": false,
        "gui_history": false,
        "gui_saved_state_changed": false,
        "undo_supported": false,
        "redo_supported": false,
        "message": "Extracted asset bytes to a new file atomically via temporary file and rename. The input project was not modified. No GUI session, GUI history, save state, undo, or redo is involved."
    }))
}
