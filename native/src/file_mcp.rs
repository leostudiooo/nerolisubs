//! File MCP server (stdio JSON-RPC) for offline NeroliSubs batch automation.
//!
//! State source: input/output files on disk. This server never connects to or
//! modifies a GUI session, never enters GUI history, never changes GUI saved
//! state, and does not provide undo or redo. It is intentionally separate from
//! the GUI MCP adapter (`crate::mcp`).

use crate::{file_commands, R};
use serde_json::{json, Map, Value};
use std::io::{self, BufRead, Write};

pub const SERVER_NAME: &str = "nerolisubs-file";

const INSPECT_DESC: &str = "Read-only inspection of an offline NeroliSubs project file. State source: the input file on disk at `input_path`; it reads that file and nothing else. It changes no state and writes no file. This is offline file processing: it never connects to, reads, or modifies any GUI session, does not enter GUI history, and does not change GUI saved or dirty state. It provides no undo or redo and does not modify the input; on success or failure the input file remains unchanged. Use the GUI read tools (for example `gui_read_project` or `gui_read_cues`) when the currently open GUI project is the state source.";

const TRANSFORM_DESC: &str = "Read a NeroliSubs project or subtitle file, apply all `operations` in order as one atomic batch to an in-memory clone, and write the result atomically to `output_path`. State source: the input file on disk at `input_path`. This is offline file processing. It does not connect to, read, or modify a GUI session, does not enter GUI history, and does not change GUI saved state. It does not provide undo or redo; `undo` and `redo` are invalid operations. The input file is never modified unless `in_place` is explicitly true. If `output_path` is omitted the call is a read-only simulation that writes nothing. An existing `output_path` is never replaced unless `overwrite` is explicitly true. If any argument, parse, or operation fails, no output file is created or replaced and the input file and any existing output file remain unchanged. Use `gui_apply_operations` when the currently open GUI project should change.";

const CONVERT_DESC: &str = "Convert a NeroliSubs project or subtitle file to another supported subtitle or project format. State source: the input file on disk at `input_path`. It reads and parses that file, builds the converted output in memory, and, only when `output_path` is given (or `in_place` is explicitly true), writes it atomically via a temporary file and rename. It writes no file when `output_path` is omitted (read-only preview). This is offline file processing: it never connects to, reads, or modifies a GUI session, does not enter GUI history, and does not change GUI saved state. It provides no undo or redo. The input file is never modified unless `in_place` is explicitly true. An existing `output_path` is never replaced unless `overwrite` is explicitly true. On any failure no output file is created or replaced and the input file and any existing output file remain unchanged. Use `gui_apply_operations` (or the other `gui_*` tools) when the currently open GUI project should change.";

const CHECK_DESC: &str = "Validate subtitle timing, overlaps, and content of an offline NeroliSubs project or subtitle file and return a JSON report. State source: the input file on disk at `input_path`. It is read-only: it changes no state and writes no file. A timeline violation returns `valid: false` with `errors`; an unreadable or malformed file returns an error. This is offline file processing: it never connects to, reads, or modifies a GUI session, does not enter GUI history, and does not change GUI saved state. It provides no undo or redo. On success or failure the input file remains unchanged. Use the GUI read or plan tools (for example `gui_read_project` or `gui_plan_operations`) when the currently open GUI project is the state source.";

const EXTRACT_DESC: &str = "Extract embedded audio or background image bytes from an offline NeroliSubs project file. State source: the input file on disk at `input_path`. It reads that project and writes the decoded asset bytes to `output_path` atomically via a temporary file and rename. This is offline file processing: it never connects to, reads, or modifies a GUI session, does not enter GUI history, and does not change GUI saved state. It provides no undo or redo. `input_path` is never modified and `in_place` is not supported. An existing `output_path` is never replaced unless `overwrite` is explicitly true. On any failure no output file is created or replaced and the input file and any existing output file remain unchanged. Use `gui_read_project` (or the other `gui_*` tools) when the currently open GUI project is the state source.";

const INPUT_DESC: &str = "State source: path to the input file on disk. It is opened read-only and is never modified unless `in_place` is explicitly true (tools without `in_place` never modify it).";
const INPUT_READONLY_DESC: &str = "State source: path to the input file on disk. Opened read-only; this tool writes no file and never modifies the input.";
const OUTPUT_TRANSFORM_DESC: &str = "Destination path on disk (.json or .nsubs). Omit to run a read-only simulation that writes nothing. If this path already exists, `overwrite` must be explicitly true. If it resolves to `input_path`, `in_place` must be explicitly true. Writes are made to a temporary file in the destination directory and then atomically renamed into place.";
const OUTPUT_CONVERT_DESC: &str = "Destination path on disk (.nsubs, .json, .srt, .vtt, or .lrc). Omit to run a read-only preview that writes nothing. If this path already exists, `overwrite` must be explicitly true. If it resolves to `input_path`, `in_place` must be explicitly true. Writes are made to a temporary file in the destination directory and then atomically renamed into place.";
const OUTPUT_EXTRACT_DESC: &str = "Required destination file for the extracted raw bytes. It must not resolve to `input_path`, and `in_place` is not supported. If this path already exists, `overwrite` must be explicitly true. Writes are made to a temporary file in the destination directory and then atomically renamed into place.";
const IN_PLACE_DESC: &str = "Must be explicitly set to `true` (boolean, not a string or number) to allow modifying `input_path` in place; default `false`. When true, `output_path` must be omitted or resolve to `input_path`. File tools keep no undo or redo history even in place.";
const OVERWRITE_DESC: &str = "Must be explicitly set to `true` (boolean, not a string or number) to replace an already existing `output_path`; default `false`. It never authorizes overwriting `input_path` without `in_place: true`.";
const OPS_DESC: &str = "Ordered, non-empty batch of operations (at most 100) applied as one atomic transaction to an in-memory clone of the file document. Times are integer milliseconds and indices are zero-based. `undo` and `redo` are invalid: file tools have no undo/redo history. If any operation is invalid, the whole batch is rejected and no output file is created or replaced.";
const MODE_DESC: &str = "Text/draft mode: auto, zh, en, en-zh, or zh-en. Defaults to auto.";
const LIMIT_DESC: &str = "LRC maximum cue length in seconds, from 0.1 to 60. Default 5.";
const DURATION_DESC: &str = "Optional audio duration in seconds (>= 0) used to reject cues that extend past the end. 0 or omitted means unknown.";
const LAYOUT_DESC: &str =
    "Project layout: portrait, landscape, or led. Defaults to the existing value or portrait.";
const SOURCE_DESC: &str = "Source glyph variant: auto, sc, tc, hc, hk, jp, or kr. Defaults to the existing value or auto.";
const FONT_DESC: &str =
    "Target font variant: sc, tc, hc, or hk. Defaults to the existing value or sc.";
const TITLE_DESC: &str =
    "Optional project title override. Defaults to the existing title or the input file name.";
const ASSET_DESC: &str = "Embedded asset to extract: audio (default) or background. A missing asset fails without creating or replacing output.";

fn string_schema(description: &str) -> Value {
    json!({"type": "string", "minLength": 1, "description": description})
}

fn enum_schema(values: &[&str], description: &str) -> Value {
    json!({"type": "string", "enum": values, "description": description})
}

fn bool_schema(description: &str) -> Value {
    json!({"type": "boolean", "default": false, "description": description})
}

fn seconds_schema(minimum: f64, maximum: Option<f64>, description: &str) -> Value {
    let mut schema = json!({"type": "number", "minimum": minimum, "description": description});
    if let Some(max) = maximum {
        schema["maximum"] = json!(max);
    }
    schema
}

fn operations_schema() -> Value {
    let mut schema = crate::mcp::metadata()["docs"]["operations"].clone();
    schema["description"] = json!(OPS_DESC);
    schema["maxItems"] = json!(file_commands::MAX_OPERATIONS);
    schema
}
fn input_schema(properties: Vec<(&str, Value)>, required: &[&str]) -> Value {
    let mut props = Map::new();
    for (key, value) in properties {
        props.insert(key.to_string(), value);
    }
    let required_list: Vec<Value> = required.iter().map(|key| json!(key)).collect();
    json!({
        "type": "object",
        "properties": Value::Object(props),
        "required": required_list,
        "additionalProperties": false
    })
}

fn tool(name: &str, description: &str, input_schema: Value, read_only: bool) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": input_schema,
        "annotations": {
            "readOnlyHint": read_only,
            "destructiveHint": !read_only,
            "idempotentHint": read_only,
            "openWorldHint": false
        }
    })
}

/// Tool definitions exposed by the file MCP server. Every tool name starts
/// with `file_` and every description states the file state source, absence of
/// GUI state/history, absence of undo/redo, failure invariance, and the GUI
/// alternative.
pub fn tool_specs() -> Vec<Value> {
    vec![
        tool(
            "file_inspect_project",
            INSPECT_DESC,
            input_schema(vec![("input_path", string_schema(INPUT_READONLY_DESC))], &["input_path"]),
            true,
        ),
        tool(
            "file_transform_project",
            TRANSFORM_DESC,
            input_schema(
                vec![
                    ("input_path", string_schema(INPUT_DESC)),
                    ("output_path", string_schema(OUTPUT_TRANSFORM_DESC)),
                    ("operations", operations_schema()),
                    ("in_place", bool_schema(IN_PLACE_DESC)),
                    ("overwrite", bool_schema(OVERWRITE_DESC)),
                    ("mode", enum_schema(&["auto", "zh", "en", "en-zh", "zh-en"], MODE_DESC)),
                    ("limit", seconds_schema(0.1, Some(60.0), LIMIT_DESC)),
                    ("duration", seconds_schema(0.0, None, DURATION_DESC)),
                    ("layout", enum_schema(&["portrait", "landscape", "led"], LAYOUT_DESC)),
                    ("sourceVariant", enum_schema(&["auto", "sc", "tc", "hc", "hk", "jp", "kr"], SOURCE_DESC)),
                    ("fontVariant", enum_schema(&["sc", "tc", "hc", "hk"], FONT_DESC)),
                    ("title", string_schema(TITLE_DESC)),
                ],
                &["input_path", "operations"],
            ),
            false,
        ),
        tool(
            "file_convert_subtitles",
            CONVERT_DESC,
            input_schema(
                vec![
                    ("input_path", string_schema(INPUT_DESC)),
                    ("output_path", string_schema(OUTPUT_CONVERT_DESC)),
                    ("in_place", bool_schema(IN_PLACE_DESC)),
                    ("overwrite", bool_schema(OVERWRITE_DESC)),
                    ("mode", enum_schema(&["auto", "zh", "en", "en-zh", "zh-en"], MODE_DESC)),
                    ("limit", seconds_schema(0.1, Some(60.0), LIMIT_DESC)),
                    ("duration", seconds_schema(0.0, None, DURATION_DESC)),
                    ("layout", enum_schema(&["portrait", "landscape", "led"], LAYOUT_DESC)),
                    ("sourceVariant", enum_schema(&["auto", "sc", "tc", "hc", "hk", "jp", "kr"], SOURCE_DESC)),
                    ("fontVariant", enum_schema(&["sc", "tc", "hc", "hk"], FONT_DESC)),
                    ("title", string_schema(TITLE_DESC)),
                ],
                &["input_path"],
            ),
            false,
        ),
        tool(
            "file_check_project",
            CHECK_DESC,
            input_schema(
                vec![
                    ("input_path", string_schema(INPUT_READONLY_DESC)),
                    ("mode", enum_schema(&["auto", "zh", "en", "en-zh", "zh-en"], MODE_DESC)),
                    ("limit", seconds_schema(0.1, Some(60.0), LIMIT_DESC)),
                    ("duration", seconds_schema(0.0, None, DURATION_DESC)),
                ],
                &["input_path"],
            ),
            true,
        ),
        tool(
            "file_extract_asset",
            EXTRACT_DESC,
            input_schema(
                vec![
                    ("input_path", string_schema("State source: path to the .json or .nsubs project file on disk. Opened read-only; this tool never modifies `input_path` and does not support `in_place`.")),
                    ("output_path", string_schema(OUTPUT_EXTRACT_DESC)),
                    ("asset", enum_schema(&["audio", "background"], ASSET_DESC)),
                    ("overwrite", bool_schema(OVERWRITE_DESC)),
                ],
                &["input_path", "output_path"],
            ),
            false,
        ),
    ]
}

/// Tool definitions as a JSON array (MCP `tools/list` result payload).
pub fn tools() -> Value {
    Value::Array(tool_specs())
}

// ---------------------------------------------------------------------------
// Schema validation and dispatch
// ---------------------------------------------------------------------------

fn invalid(message: impl AsRef<str>) -> String {
    format!("INVALID_ARGUMENTS: {}", message.as_ref())
}

pub(crate) fn validate(value: &Value, schema: &Value) -> R<()> {
    if let Some(options) = schema.get("oneOf").and_then(Value::as_array) {
        if options.iter().any(|option| validate(value, option).is_ok()) {
            return Ok(());
        }
        return Err(invalid("value does not match any allowed operation schema"));
    }
    if let Some(constant) = schema.get("const") {
        if constant != value {
            return Err(invalid("value does not match the required constant"));
        }
    }
    if let Some(choices) = schema.get("enum").and_then(Value::as_array) {
        if !choices.contains(value) {
            return Err(invalid("value is not one of the allowed choices"));
        }
    }
    match schema.get("type").and_then(Value::as_str) {
        Some("object") => {
            let object = value
                .as_object()
                .ok_or_else(|| invalid("expected an object"))?;
            if let Some(required) = schema.get("required").and_then(Value::as_array) {
                for key in required {
                    let key = key.as_str().unwrap_or("");
                    if !object.contains_key(key) {
                        return Err(invalid(format!("missing required parameter `{key}`")));
                    }
                }
            }
            let properties = schema.get("properties").and_then(Value::as_object);
            for (key, item) in object {
                if let Some(spec) = properties.and_then(|props| props.get(key)) {
                    validate(item, spec).map_err(|e| format!("{e} (parameter `{key}`)"))?;
                } else if schema.get("additionalProperties") == Some(&Value::Bool(false)) {
                    return Err(invalid(format!("unknown parameter `{key}`")));
                }
            }
        }
        Some("array") => {
            let array = value
                .as_array()
                .ok_or_else(|| invalid("expected an array"))?;
            if let Some(max) = schema.get("maxItems").and_then(Value::as_u64) {
                if array.len() as u64 > max {
                    return Err(invalid(format!("array exceeds maximum of {max} items")));
                }
            }
            if let Some(min) = schema.get("minItems").and_then(Value::as_u64) {
                if (array.len() as u64) < min {
                    return Err(invalid(format!("array requires at least {min} item(s)")));
                }
            }
            if let Some(items) = schema.get("items") {
                for item in array {
                    validate(item, items)?;
                }
            }
        }
        Some("integer") => {
            let number = value
                .as_i64()
                .ok_or_else(|| invalid("expected an integer"))?;
            if let Some(min) = schema.get("minimum").and_then(Value::as_i64) {
                if number < min {
                    return Err(invalid("integer is below the minimum"));
                }
            }
            if let Some(max) = schema.get("maximum").and_then(Value::as_i64) {
                if number > max {
                    return Err(invalid("integer is above the maximum"));
                }
            }
        }
        Some("number") => {
            let number = value
                .as_f64()
                .filter(|n| n.is_finite())
                .ok_or_else(|| invalid("expected a finite number"))?;
            if let Some(min) = schema.get("minimum").and_then(Value::as_f64) {
                if number < min {
                    return Err(invalid("number is below the minimum"));
                }
            }
            if let Some(max) = schema.get("maximum").and_then(Value::as_f64) {
                if number > max {
                    return Err(invalid("number is above the maximum"));
                }
            }
        }
        Some("string") => {
            let text = value.as_str().ok_or_else(|| invalid("expected a string"))?;
            if let Some(min) = schema.get("minLength").and_then(Value::as_u64) {
                if (text.chars().count() as u64) < min {
                    return Err(invalid("string is shorter than minLength"));
                }
            }
        }
        Some("boolean") => {
            if !value.is_boolean() {
                return Err(invalid("expected a boolean"));
            }
        }
        Some("null") => {
            if !value.is_null() {
                return Err(invalid("expected null"));
            }
        }
        _ => {}
    }
    Ok(())
}

/// Run one file MCP tool with runtime schema validation.
pub fn call(name: &str, args: &Value) -> R<Value> {
    let specs = tool_specs();
    let spec = specs
        .iter()
        .find(|spec| spec.get("name").and_then(Value::as_str) == Some(name))
        .ok_or_else(|| {
            format!(
                "UNKNOWN_TOOL: unknown file tool `{name}`; available tools: file_inspect_project, file_transform_project, file_convert_subtitles, file_check_project, file_extract_asset"
            )
        })?;
    if let Some(operations) = args.get("operations").and_then(Value::as_array) {
        for (index, action) in operations.iter().enumerate() {
            if let Some(op) = action.get("op").and_then(Value::as_str) {
                if op == "undo" || op == "redo" {
                    return Err(format!(
                        "UNSUPPORTED_OPERATION: operation {} uses `{op}`, which is invalid in file operations; file tools have no undo/redo history",
                        index + 1
                    ));
                }
            }
        }
    }
    validate(args, &spec["inputSchema"])?;
    let mut result = file_commands::dispatch(name, args)?;
    if let Some(object) = result.as_object_mut() {
        object.insert("state_source".to_string(), json!("input_file"));
        object.insert("gui_session".to_string(), json!(false));
        object.insert("gui_history".to_string(), json!(false));
        object.insert("gui_saved_state_changed".to_string(), json!(false));
        object.insert("undo_supported".to_string(), json!(false));
        object.insert("redo_supported".to_string(), json!(false));
    }
    Ok(result)
}

/// Alias for `call` for callers that prefer an explicit verb.
pub fn call_tool(name: &str, args: &Value) -> R<Value> {
    call(name, args)
}

// ---------------------------------------------------------------------------
// JSON-RPC stdio transport
// ---------------------------------------------------------------------------

fn tool_result(result: R<Value>) -> Value {
    match result {
        Ok(data) => json!({
            "structuredContent": data,
            "content": [{"type": "text", "text": data.to_string()}]
        }),
        Err(message) => json!({
            "isError": true,
            "content": [{"type": "text", "text": message}]
        }),
    }
}

/// Handle one parsed JSON-RPC request. Notifications (requests without `id`)
/// produce no reply.
pub fn handle_request(request: &Value) -> Option<Value> {
    let id = request.get("id")?.clone();
    let mut reply = json!({"jsonrpc": "2.0", "id": id});
    let params = request.get("params").unwrap_or(&Value::Null);
    match request.get("method").and_then(Value::as_str) {
        Some("initialize") => {
            let protocol = match params.get("protocolVersion").and_then(Value::as_str) {
                Some(version @ ("2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25")) => {
                    version
                }
                _ => "2025-06-18",
            };
            reply["result"] = json!({
                "protocolVersion": protocol,
                "capabilities": {"tools": {}},
                "serverInfo": {
                    "name": SERVER_NAME,
                    "version": env!("CARGO_PKG_VERSION")
                },
                "instructions": "Offline file MCP server. State source is the input and output files on disk. It does not connect to or modify a GUI session, does not enter GUI history, does not change GUI saved state, and provides no undo or redo. Every tool name starts with file_ and uses explicit input_path/output_path; input_path is never modified unless in_place is explicitly true, and existing output_path requires overwrite=true."
            });
        }
        Some("ping") => reply["result"] = json!({}),
        Some("tools/list") => reply["result"] = json!({"tools": tools()}),
        Some("tools/call") => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let empty = json!({});
            let args = match params.get("arguments") {
                Some(value) if !value.is_null() => value,
                _ => &empty,
            };
            reply["result"] = tool_result(call(name, args));
        }
        _ => {
            reply["error"] = json!({"code": -32601, "message": "Method not found"});
        }
    }
    Some(reply)
}

/// Serve line-delimited JSON-RPC on the supplied reader/writer.
pub fn serve<Rd: BufRead, Wr: Write>(reader: &mut Rd, writer: &mut Wr) -> R<()> {
    let mut line = String::new();
    loop {
        line.clear();
        let read = reader
            .read_line(&mut line)
            .map_err(|e| format!("stdio read error: {e}"))?;
        if read == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let request: Value = match serde_json::from_str(trimmed) {
            Ok(value) => value,
            Err(_) => {
                writeln!(
                    writer,
                    r#"{{"jsonrpc":"2.0","id":null,"error":{{"code":-32700,"message":"Parse error"}}}}"#
                )
                .map_err(|e| format!("stdio write error: {e}"))?;
                writer
                    .flush()
                    .map_err(|e| format!("stdio write error: {e}"))?;
                continue;
            }
        };
        if let Some(reply) = handle_request(&request) {
            writeln!(writer, "{reply}").map_err(|e| format!("stdio write error: {e}"))?;
            writer
                .flush()
                .map_err(|e| format!("stdio write error: {e}"))?;
        }
    }
    Ok(())
}

/// Entry point for `nerolisubs mcp-file`.
pub fn run(args: &[String]) -> R<String> {
    if args.len() > 1 {
        return Err("USAGE: nerolisubs mcp-file".to_string());
    }
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = stdin.lock();
    let mut writer = stdout.lock();
    serve(&mut reader, &mut writer)?;
    Ok(String::new())
}
