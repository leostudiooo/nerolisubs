use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

struct McpRun {
    responses: Vec<Value>,
    status: Option<i32>,
    stdout: String,
    stderr: String,
}

fn binary() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_nerolisubs-cli"))
}

fn run_mcp(args: &[&str], cwd: &Path, requests: &[Value]) -> McpRun {
    let mut child = Command::new(binary())
        .args(args)
        .current_dir(cwd)
        .env_remove("DISPLAY")
        .env_remove("WAYLAND_DISPLAY")
        .env_remove("NEROLI_GUI_SESSION")
        .env_remove("NEROLI_SESSION_DIR")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap_or_else(|error| panic!("无法启动原生 `nerolisubs`：{error}"));

    let mut stdin = child.stdin.take().expect("MCP stdin 未打开");
    let mut write_error = None;
    for request in requests {
        if let Err(error) = writeln!(stdin, "{request}") {
            write_error = Some(error);
            break;
        }
    }
    drop(stdin);

    let output = child
        .wait_with_output()
        .expect("等待 `nerolisubs mcp-file` 退出失败");
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    let responses = stdout
        .lines()
        .filter(|line| !line.trim().is_empty())
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .collect::<Vec<_>>();

    if let Some(error) = write_error {
        if responses.is_empty() {
            return McpRun {
                responses,
                status: output.status.code(),
                stdout,
                stderr: format!("{stderr}\nstdin write failed: {error}"),
            };
        }
    }

    McpRun {
        responses,
        status: output.status.code(),
        stdout,
        stderr,
    }
}

fn initialize_request() -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": { "name": "native-contract-tests", "version": "0" }
        }
    })
}

fn list_tools_request(id: u64) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "tools/list",
        "params": {}
    })
}

fn call_tool_request(id: u64, name: &str, arguments: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "tools/call",
        "params": { "name": name, "arguments": arguments }
    })
}

fn response<'a>(run: &'a McpRun, id: u64) -> Option<&'a Value> {
    run.responses
        .iter()
        .find(|response| response.get("id").and_then(Value::as_u64) == Some(id))
}

fn ensure_initialized(run: &McpRun) {
    let initialized = response(run, 1)
        .and_then(|value| value.get("result"))
        .and_then(|value| value.get("protocolVersion"))
        .is_some();
    assert!(
        initialized,
        "接口待接：`nerolisubs mcp-file` 必须作为独立 stdio MCP 服务运行，且无需 GUI 会话。\nstatus={:?}\nstderr={}\nstdout={}",
        run.status, run.stderr, run.stdout
    );
}

fn tool_spec<'a>(run: &'a McpRun, list_id: u64, name: &str) -> &'a Value {
    let tools = response(run, list_id)
        .and_then(|value| value.pointer("/result/tools"))
        .and_then(Value::as_array)
        .unwrap_or_else(|| {
            panic!(
                "接口待接：`mcp-file` 的 tools/list 未返回工具数组。\nstatus={:?}\nstderr={}\nstdout={}",
                run.status, run.stderr, run.stdout
            )
        });
    tools
        .iter()
        .find(|tool| tool.get("name").and_then(Value::as_str) == Some(name))
        .unwrap_or_else(|| {
            let names = tools
                .iter()
                .filter_map(|tool| tool.get("name").and_then(Value::as_str))
                .collect::<Vec<_>>();
            panic!(
                "接口待接：文件 MCP 尚未暴露 `{name}`。当前工具：{names:?}；需要按 docs/cli-mcp-architecture.md 分开 file_* 与 gui_* 契约。"
            )
        })
}

fn tool_error(response: &Value, context: &str) {
    assert_eq!(
        response.pointer("/result/isError").and_then(Value::as_bool),
        Some(true),
        "{context} 应返回 MCP isError=true，实际响应：{response}"
    );
}

fn tool_success(response: &Value, context: &str) {
    assert!(
        response.pointer("/result").is_some()
            && response.pointer("/result/isError").and_then(Value::as_bool) != Some(true),
        "{context} 应成功，实际响应：{response}"
    );
}

fn project_text() -> String {
    serde_json::to_string_pretty(&json!({
        "nerolisubs": 1,
        "title": "file-mcp-contract",
        "layout": "portrait",
        "sourceVariant": "auto",
        "fontVariant": "sc",
        "editor": {
            "draft": "",
            "joins": [],
            "mode": "zh",
            "limit": 5
        },
        "slides": [
            {
                "type": "lyric",
                "start": 0,
                "end": 1,
                "lines": [{ "zh": "甲" }]
            },
            {
                "type": "lyric",
                "start": 1,
                "end": 2,
                "lines": [{ "zh": "乙" }]
            }
        ]
    }))
    .expect("夹具工程序列化失败")
}

fn transform_arguments(input: &Path, output: &Path, operations: Value) -> Value {
    json!({
        "input_path": input.to_string_lossy(),
        "output_path": output.to_string_lossy(),
        "operations": operations
    })
}

fn replacement_option(spec: &Value) -> Option<(String, Value)> {
    let properties = spec.pointer("/inputSchema/properties")?.as_object()?;
    for (name, property) in properties {
        let lower = name.to_ascii_lowercase();
        let named_for_replace =
            lower.contains("replace") || lower.contains("overwrite") || lower == "force";
        if named_for_replace && property.get("type").and_then(Value::as_str) == Some("boolean") {
            return Some((name.clone(), json!(true)));
        }
        if let Some(values) = property.get("enum").and_then(Value::as_array) {
            if let Some(value) = values
                .iter()
                .find(|value| value.as_str() == Some("replace"))
            {
                return Some((name.clone(), value.clone()));
            }
        }
    }
    None
}

fn contains_operation_constant(value: &Value, operation: &str) -> bool {
    match value {
        Value::Object(map) => {
            if map.get("const").and_then(Value::as_str) == Some(operation) {
                return true;
            }
            if map
                .get("enum")
                .and_then(Value::as_array)
                .is_some_and(|values| values.iter().any(|value| value.as_str() == Some(operation)))
            {
                return true;
            }
            map.values()
                .any(|value| contains_operation_constant(value, operation))
        }
        Value::Array(values) => values
            .iter()
            .any(|value| contains_operation_constant(value, operation)),
        _ => false,
    }
}

#[test]
fn file_transform_runs_without_gui_and_preserves_input_file() {
    let dir = tempfile::tempdir().expect("无法创建临时目录");
    let input = dir.path().join("input.json");
    let output = dir.path().join("output.json");
    let original = project_text();
    fs::write(&input, &original).expect("无法写入夹具工程");

    let run = run_mcp(
        &["mcp-file"],
        dir.path(),
        &[
            initialize_request(),
            list_tools_request(2),
            call_tool_request(
                3,
                "file_transform_project",
                transform_arguments(&input, &output, json!([{ "op": "shift", "ms": 250 }])),
            ),
        ],
    );
    ensure_initialized(&run);
    let spec = tool_spec(&run, 2, "file_transform_project");
    assert!(
        spec.pointer("/inputSchema/properties/output_path")
            .is_some(),
        "接口待接：file_transform_project 必须显式接收 output_path"
    );
    let result = response(&run, 3).unwrap_or_else(|| {
        panic!(
            "接口待接：file_transform_project 未返回结果。\nstatus={:?}\nstderr={}\nstdout={}",
            run.status, run.stderr, run.stdout
        )
    });
    tool_success(result, "无 GUI 文件转换");

    assert_eq!(
        fs::read_to_string(&input).expect("无法读取原始输入"),
        original,
        "文件 MCP 不得修改输入工程"
    );
    let written = fs::read_to_string(&output).expect("文件 MCP 未生成输出工程");
    assert_ne!(written, original, "输出工程应反映已执行的转换");
    serde_json::from_str::<Value>(&written).expect("输出工程应为合法 JSON");

    let entries = fs::read_dir(dir.path())
        .expect("无法检查临时目录")
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect::<Vec<_>>();
    assert!(entries.iter().any(|name| name == "input.json"));
    assert!(entries.iter().any(|name| name == "output.json"));
    assert!(
        entries.iter().all(|name| {
            !matches!(
                Path::new(name).extension().and_then(|ext| ext.to_str()),
                Some("req" | "res" | "preview")
            )
        }),
        "文件 MCP 不应依赖或创建任何 GUI 会话桥接文件：{entries:?}"
    );
}

#[test]
fn failed_transform_does_not_create_output_or_change_input() {
    let dir = tempfile::tempdir().expect("无法创建临时目录");
    let input = dir.path().join("input.json");
    let output = dir.path().join("missing.json");
    let original = project_text();
    fs::write(&input, &original).expect("无法写入夹具工程");

    let run = run_mcp(
        &["mcp-file"],
        dir.path(),
        &[
            initialize_request(),
            call_tool_request(
                2,
                "file_transform_project",
                transform_arguments(
                    &input,
                    &output,
                    json!([
                        { "op": "shift", "ms": 250 },
                        { "op": "remove", "index": 99 }
                    ]),
                ),
            ),
        ],
    );
    ensure_initialized(&run);
    let result = response(&run, 2).unwrap_or_else(|| {
        panic!(
            "接口待接：file_transform_project 未返回结果。\nstatus={:?}\nstderr={}\nstdout={}",
            run.status, run.stderr, run.stdout
        )
    });
    tool_error(result, "包含无效操作的整批转换");
    assert!(!output.exists(), "失败批次不得创建输出文件");
    assert_eq!(
        fs::read_to_string(&input).expect("无法读取原始输入"),
        original,
        "失败批次不得修改输入文件"
    );
}

#[test]
fn existing_output_requires_explicit_replacement_and_failure_is_atomic() {
    let dir = tempfile::tempdir().expect("无法创建临时目录");
    let input = dir.path().join("input.json");
    let output = dir.path().join("output.json");
    let original = project_text();
    let sentinel = "{ \"sentinel\": true }\n";
    fs::write(&input, &original).expect("无法写入夹具工程");
    fs::write(&output, sentinel).expect("无法写入哨兵输出");

    let valid = json!([{ "op": "shift", "ms": 250 }]);
    let invalid = json!([
        { "op": "shift", "ms": 250 },
        { "op": "remove", "index": 99 }
    ]);

    let discovery = run_mcp(
        &["mcp-file"],
        dir.path(),
        &[initialize_request(), list_tools_request(2)],
    );
    ensure_initialized(&discovery);
    let spec = tool_spec(&discovery, 2, "file_transform_project");

    let no_permission = run_mcp(
        &["mcp-file"],
        dir.path(),
        &[
            initialize_request(),
            call_tool_request(
                2,
                "file_transform_project",
                transform_arguments(&input, &output, valid.clone()),
            ),
        ],
    );
    ensure_initialized(&no_permission);
    let refused = response(&no_permission, 2).unwrap_or_else(|| {
        panic!(
            "接口待接：file_transform_project 未返回结果。\nstatus={:?}\nstderr={}\nstdout={}",
            no_permission.status, no_permission.stderr, no_permission.stdout
        )
    });
    tool_error(refused, "未显式允许时覆盖已有输出");
    assert_eq!(
        fs::read_to_string(&output).expect("无法读取哨兵输出"),
        sentinel,
        "未显式允许时不得覆盖已有输出"
    );

    let (option, value) = replacement_option(spec).unwrap_or_else(|| {
        panic!(
            "接口待接：file_transform_project 必须提供显式的覆盖/替换参数（如布尔 replace/overwrite），以允许替换已有输出。Schema：{spec}"
        )
    });

    let mut invalid_args = transform_arguments(&input, &output, invalid);
    invalid_args[&option] = value.clone();
    let failed = run_mcp(
        &["mcp-file"],
        dir.path(),
        &[
            initialize_request(),
            call_tool_request(2, "file_transform_project", invalid_args),
        ],
    );
    ensure_initialized(&failed);
    tool_error(
        response(&failed, 2).unwrap_or_else(|| {
            panic!(
                "接口待接：file_transform_project 未返回结果。\nstatus={:?}\nstderr={}\nstdout={}",
                failed.status, failed.stderr, failed.stdout
            )
        }),
        "显式允许替换但批次包含无效操作",
    );
    assert_eq!(
        fs::read_to_string(&output).expect("无法读取哨兵输出"),
        sentinel,
        "失败批次必须原子回滚，已有输出保持不变"
    );

    let mut valid_args = transform_arguments(&input, &output, valid);
    valid_args[&option] = value;
    let replaced = run_mcp(
        &["mcp-file"],
        dir.path(),
        &[
            initialize_request(),
            call_tool_request(2, "file_transform_project", valid_args),
        ],
    );
    ensure_initialized(&replaced);
    tool_success(
        response(&replaced, 2).unwrap_or_else(|| {
            panic!(
                "接口待接：file_transform_project 未返回结果。\nstatus={:?}\nstderr={}\nstdout={}",
                replaced.status, replaced.stderr, replaced.stdout
            )
        }),
        "显式允许替换已有输出",
    );
    let written = fs::read_to_string(&output).expect("无法读取替换后的输出");
    assert_ne!(written, sentinel, "显式替换成功后输出应更新");
    assert_eq!(
        fs::read_to_string(&input).expect("无法读取原始输入"),
        original,
        "替换输出时输入工程仍须保持不变"
    );
}

#[test]
fn file_mcp_does_not_expose_or_accept_undo_and_redo() {
    let dir = tempfile::tempdir().expect("无法创建临时目录");
    let input = dir.path().join("input.json");
    let output = dir.path().join("output.json");
    let mixed_output = dir.path().join("mixed.json");
    let original = project_text();
    fs::write(&input, &original).expect("无法写入夹具工程");

    let run = run_mcp(
        &["mcp-file"],
        dir.path(),
        &[
            initialize_request(),
            list_tools_request(2),
            call_tool_request(
                3,
                "file_transform_project",
                transform_arguments(&input, &output, json!([{ "op": "undo" }])),
            ),
            call_tool_request(
                4,
                "file_transform_project",
                transform_arguments(&input, &output, json!([{ "op": "redo" }])),
            ),
            call_tool_request(
                5,
                "file_transform_project",
                transform_arguments(
                    &input,
                    &mixed_output,
                    json!([
                        { "op": "shift", "ms": 250 },
                        { "op": "undo" }
                    ]),
                ),
            ),
        ],
    );
    ensure_initialized(&run);
    let spec = tool_spec(&run, 2, "file_transform_project");
    assert!(
        spec.pointer("/inputSchema/properties/operations").is_some(),
        "接口待接：file_transform_project 缺少 operations Schema：{spec}"
    );
    assert!(
        !contains_operation_constant(spec, "undo") && !contains_operation_constant(spec, "redo"),
        "文件 MCP 的 Schema 不得声明 undo/redo"
    );

    for (id, label) in [(3, "undo"), (4, "redo"), (5, "混合批次中的 undo")] {
        let result = response(&run, id).unwrap_or_else(|| {
            panic!(
                "接口待接：file_transform_project 未返回 {label} 的结果。\nstatus={:?}\nstderr={}\nstdout={}",
                run.status, run.stderr, run.stdout
            )
        });
        tool_error(result, label);
    }
    assert!(!output.exists(), "拒绝 undo/redo 时不得创建输出文件");
    assert!(!mixed_output.exists(), "拒绝混合批次时不得写入部分结果");
    assert_eq!(
        fs::read_to_string(&input).expect("无法读取原始输入"),
        original,
        "拒绝 undo/redo 时输入文件必须保持不变"
    );
}
