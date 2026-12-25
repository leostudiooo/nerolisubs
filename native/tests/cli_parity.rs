use nerolisubs_core::archive;
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Output},
};

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("native 目录必须有仓库父目录")
        .to_path_buf()
}

fn rust_bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_nerolisubs-cli"))
}

#[derive(Debug)]
struct Run {
    status: Option<i32>,
    success: bool,
    stdout: String,
    stderr: String,
}

fn finish(output: Output) -> Run {
    Run {
        status: output.status.code(),
        success: output.status.success(),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    }
}

fn configure(command: &mut Command, cwd: &Path, envs: &[(&str, &str)]) {
    command
        .current_dir(cwd)
        .env_remove("NEROLI_RENDER_PLAN")
        .env_remove("NEROLI_GUI_SESSION")
        .env_remove("NEROLI_SESSION_DIR");
    for (key, value) in envs {
        command.env(key, value);
    }
}

fn run_js(cwd: &Path, args: &[&str], envs: &[(&str, &str)]) -> Run {
    let script = repo_root().join("cli/reference.mjs");
    let mut command = Command::new("node");
    command.arg(script).args(args);
    configure(&mut command, cwd, envs);
    finish(
        command
            .output()
            .unwrap_or_else(|error| panic!("无法启动旧 JS CLI（需要 node）：{error}")),
    )
}

fn run_rust(cwd: &Path, args: &[&str], envs: &[(&str, &str)]) -> Run {
    let mut command = Command::new(rust_bin());
    command.args(args);
    configure(&mut command, cwd, envs);
    finish(
        command
            .output()
            .unwrap_or_else(|error| panic!("无法启动 Rust CLI：{error}")),
    )
}

fn expect_success<'a>(run: &'a Run, label: &str) -> &'a str {
    assert!(
        run.success,
        "{label} 应成功\nstatus={:?}\nstdout={}\nstderr={}",
        run.status, run.stdout, run.stderr
    );
    &run.stdout
}

fn json_stdout(run: &Run, label: &str) -> Value {
    let text = expect_success(run, label);
    serde_json::from_str(text)
        .unwrap_or_else(|error| panic!("{label} 输出不是有效 JSON：{error}\n{text}"))
}

fn fixture_project() -> Value {
    json!({
        "title": "潮声",
        "audio": "./song.wav",
        "layout": "portrait",
        "sourceVariant": "jp",
        "fontVariant": "sc",
        "slides": [
            {
                "type": "title",
                "start": 0,
                "end": 3,
                "titleZh": "潮声",
                "titleEn": "潮騒",
                "cast": "合唱团"
            },
            {
                "type": "lyric",
                "start": 3.25,
                "end": 7,
                "lines": [
                    { "en": "海の向こうに", "zh": "在海的那一边" },
                    { "en": "朝が来る", "zh": "晨光初现" }
                ]
            },
            { "type": "blank", "start": 7, "end": 8 },
            {
                "type": "lyric",
                "start": 8,
                "end": 11.5,
                "lines": [{ "zh": "潮声又起" }]
            }
        ]
    })
}

const SRT_FIXTURE: &str =
    "1\n00:00:01,000 --> 00:00:02,500\n你好\n\n2\n00:00:03,000 --> 00:00:04,000\n世界\n";
const AUDIO_BYTES: &[u8] = b"RIFF-fake-nerolisubs-audio-bytes";
const PNG_BYTES: &[u8] = b"\x89PNG\r\n\x1a\nnerolisubs-background";

fn seed_fixture(dir: &Path) {
    fs::write(
        dir.join("song.json"),
        serde_json::to_string_pretty(&fixture_project()).unwrap(),
    )
    .unwrap();
    fs::write(dir.join("lyrics.srt"), SRT_FIXTURE).unwrap();
    fs::write(dir.join("song.wav"), AUDIO_BYTES).unwrap();
    fs::write(dir.join("stage.png"), PNG_BYTES).unwrap();
    fs::write(dir.join("draft.txt"), "未打轴一\n未打轴二\n").unwrap();
}

fn read_json(path: &Path) -> Value {
    serde_json::from_slice(&fs::read(path).unwrap())
        .unwrap_or_else(|error| panic!("{} 不是有效 JSON：{error}", path.display()))
}

fn read_archive(path: &Path) -> Value {
    archive::unpack(&fs::read(path).unwrap())
        .unwrap_or_else(|error| panic!("{} 不是有效 .nsubs：{error}", path.display()))
}

fn pack_in(dir: &Path, runner: fn(&Path, &[&str], &[(&str, &str)]) -> Run) -> Run {
    runner(
        dir,
        &[
            "pack",
            "lyrics.srt",
            "show.nsubs",
            "--audio",
            "song.wav",
            "--background",
            "stage.png",
            "--layout",
            "led",
            "--mask",
            "off",
        ],
        &[],
    )
}

#[test]
fn project_init_pack_inspect_and_extract_match_legacy_cli() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let js_dir = root.join("js");
    let rust_dir = root.join("rust");
    fs::create_dir_all(&js_dir).unwrap();
    fs::create_dir_all(&rust_dir).unwrap();
    seed_fixture(&js_dir);
    seed_fixture(&rust_dir);

    let js_pack = pack_in(&js_dir, run_js);
    let rust_pack = pack_in(&rust_dir, run_rust);
    expect_success(&js_pack, "旧 JS CLI pack");
    expect_success(&rust_pack, "Rust CLI pack");

    let js_project = read_archive(&js_dir.join("show.nsubs"));
    let rust_project = read_archive(&rust_dir.join("show.nsubs"));
    assert_eq!(
        rust_project, js_project,
        "pack 生成的工程内容必须与旧 JS CLI 一致"
    );
    assert_eq!(
        rust_project["background"]["mask"],
        json!(false),
        "--mask off 必须写入背景设置"
    );
    assert!(rust_project["audioBase64"].is_string());
    assert!(rust_project["background"]["data"].is_string());

    let js_inspect = run_js(&js_dir, &["inspect", "show.nsubs"], &[]);
    let rust_inspect = run_rust(&rust_dir, &["inspect", "show.nsubs"], &[]);
    assert_eq!(
        json_stdout(&rust_inspect, "Rust CLI inspect"),
        json_stdout(&js_inspect, "旧 JS CLI inspect"),
        "inspect 输出应一致且省略媒体字节"
    );
    let inspected = json_stdout(&rust_inspect, "Rust CLI inspect");
    assert!(inspected.get("audioBase64").is_none());
    assert!(inspected["background"].get("data").is_none());

    let js_audio = run_js(&js_dir, &["extract", "show.nsubs", "extracted.wav"], &[]);
    let rust_audio = run_rust(&rust_dir, &["extract", "show.nsubs", "extracted.wav"], &[]);
    expect_success(&js_audio, "旧 JS CLI extract audio");
    expect_success(&rust_audio, "Rust CLI extract audio");
    assert_eq!(
        fs::read(rust_dir.join("extracted.wav")).unwrap(),
        AUDIO_BYTES
    );
    assert_eq!(fs::read(js_dir.join("extracted.wav")).unwrap(), AUDIO_BYTES);

    let js_bg = run_js(
        &js_dir,
        &[
            "extract",
            "show.nsubs",
            "extracted.png",
            "--asset",
            "background",
        ],
        &[],
    );
    let rust_bg = run_rust(
        &rust_dir,
        &[
            "extract",
            "show.nsubs",
            "extracted.png",
            "--asset",
            "background",
        ],
        &[],
    );
    expect_success(&js_bg, "旧 JS CLI extract background");
    expect_success(&rust_bg, "Rust CLI extract background");
    assert_eq!(fs::read(rust_dir.join("extracted.png")).unwrap(), PNG_BYTES);
    assert_eq!(fs::read(js_dir.join("extracted.png")).unwrap(), PNG_BYTES);

    let js_init = run_js(
        &js_dir,
        &[
            "init",
            "blank.nsubs",
            "--audio",
            "song.wav",
            "--draft",
            "draft.txt",
        ],
        &[],
    );
    let rust_init = run_rust(
        &rust_dir,
        &[
            "init",
            "blank.nsubs",
            "--audio",
            "song.wav",
            "--draft",
            "draft.txt",
        ],
        &[],
    );
    expect_success(&js_init, "旧 JS CLI init");
    expect_success(&rust_init, "Rust CLI init");
    assert_eq!(
        read_archive(&rust_dir.join("blank.nsubs")),
        read_archive(&js_dir.join("blank.nsubs")),
        "init 生成的空白工程必须与旧 JS CLI 一致"
    );
}

#[test]
fn project_edit_operations_and_overrides_match_legacy_cli() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let js_dir = root.join("js");
    let rust_dir = root.join("rust");
    fs::create_dir_all(&js_dir).unwrap();
    fs::create_dir_all(&rust_dir).unwrap();
    seed_fixture(&js_dir);
    seed_fixture(&rust_dir);
    expect_success(&pack_in(&js_dir, run_js), "旧 JS CLI 准备工程");
    expect_success(&pack_in(&rust_dir, run_rust), "Rust CLI 准备工程");

    let ops = "[{\"op\":\"shift\",\"ms\":250},{\"op\":\"group\",\"first\":0,\"last\":1}]\n";
    fs::write(js_dir.join("ops.json"), ops).unwrap();
    fs::write(rust_dir.join("ops.json"), ops).unwrap();
    let args = [
        "edit",
        "show.nsubs",
        "edited.json",
        "--ops",
        "ops.json",
        "--mode",
        "zh",
        "--limit",
        "4",
        "--layout",
        "landscape",
        "--source",
        "jp",
        "--target",
        "hk",
    ];
    let js_edit = run_js(&js_dir, &args, &[]);
    let rust_edit = run_rust(&rust_dir, &args, &[]);
    expect_success(&js_edit, "旧 JS CLI edit --ops");
    expect_success(&rust_edit, "Rust CLI edit --ops");
    let js_value = read_json(&js_dir.join("edited.json"));
    let rust_value = read_json(&rust_dir.join("edited.json"));
    assert_eq!(
        rust_value, js_value,
        "edit 的字幕结果和工程设置必须与旧 JS CLI 一致"
    );

    let patch = json!({
        "title": "改稿",
        "editor": { "mode": "en" },
        "background": { "mask": true, "brightness": 80 }
    });
    fs::write(
        js_dir.join("patch.json"),
        serde_json::to_string_pretty(&patch).unwrap(),
    )
    .unwrap();
    fs::write(
        rust_dir.join("patch.json"),
        serde_json::to_string_pretty(&patch).unwrap(),
    )
    .unwrap();
    let patch_args = [
        "edit",
        "show.nsubs",
        "patched.nsubs",
        "--patch",
        "patch.json",
        "--shift",
        "0.025",
        "--draft",
        "draft.txt",
    ];
    let js_patch = run_js(&js_dir, &patch_args, &[]);
    let rust_patch = run_rust(&rust_dir, &patch_args, &[]);
    expect_success(&js_patch, "旧 JS CLI edit --patch");
    expect_success(&rust_patch, "Rust CLI edit --patch");
    assert_eq!(
        read_archive(&rust_dir.join("patched.nsubs")),
        read_archive(&js_dir.join("patched.nsubs")),
        "patch、draft 与混合参数编辑结果必须与旧 JS CLI 一致"
    );
}

#[test]
fn subtitle_check_and_conversions_match_legacy_cli() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let js_dir = root.join("js");
    let rust_dir = root.join("rust");
    fs::create_dir_all(&js_dir).unwrap();
    fs::create_dir_all(&rust_dir).unwrap();
    seed_fixture(&js_dir);
    seed_fixture(&rust_dir);

    for args in [
        &["check", "song.json", "--duration", "12"][..],
        &["check", "lyrics.srt"][..],
    ] {
        let js = run_js(&js_dir, args, &[]);
        let rust = run_rust(&rust_dir, args, &[]);
        assert_eq!(
            json_stdout(&rust, &format!("Rust CLI {args:?}")),
            json_stdout(&js, &format!("旧 JS CLI {args:?}")),
            "{args:?} 的检查报告必须一致"
        );
    }
    assert_eq!(
        json_stdout(
            &run_rust(&rust_dir, &["check", "song.json", "--duration", "12"], &[]),
            "Rust CLI check 示例"
        ),
        json!({"count": 4, "overlaps": 0, "end": 11.5})
    );

    let conversions = [
        ("song.json", "song.srt"),
        ("song.json", "song.vtt"),
        ("song.json", "song.lrc"),
        ("song.json", "round.json"),
        ("song.json", "round.nsubs"),
        ("lyrics.srt", "parsed.json"),
    ];
    for (input, output) in conversions {
        let args = ["convert", input, output];
        let js = run_js(&js_dir, &args, &[]);
        let rust = run_rust(&rust_dir, &args, &[]);
        expect_success(&js, &format!("旧 JS CLI convert {input} -> {output}"));
        expect_success(&rust, &format!("Rust CLI convert {input} -> {output}"));
        let js_bytes = fs::read(js_dir.join(output)).unwrap();
        let rust_bytes = fs::read(rust_dir.join(output)).unwrap();
        if output.ends_with(".json") {
            assert_eq!(
                serde_json::from_slice::<Value>(&rust_bytes).unwrap(),
                serde_json::from_slice::<Value>(&js_bytes).unwrap(),
                "{input} -> {output} 的工程 JSON 必须一致"
            );
        } else if output.ends_with(".nsubs") {
            assert_eq!(
                archive::unpack(&rust_bytes).unwrap(),
                archive::unpack(&js_bytes).unwrap(),
                "{input} -> {output} 的归档工程内容必须一致"
            );
        } else {
            assert_eq!(
                String::from_utf8(rust_bytes).unwrap(),
                String::from_utf8(js_bytes).unwrap(),
                "{input} -> {output} 的字幕文本必须一致"
            );
        }
    }
}

#[test]
fn desktop_render_and_job_plans_match_legacy_cli_without_writing() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().canonicalize().unwrap();
    seed_fixture(&dir);
    expect_success(&pack_in(&dir, run_js), "旧 JS CLI 准备桌面计划工程");

    let plan_env = [("NEROLI_RENDER_PLAN", "1")];
    let cases: [(&[&str], &str); 4] = [
        (
            &["render", "song.json", "out.mp4", "--audio", "song.wav"],
            "out.mp4",
        ),
        (&["qc", "show.nsubs"], "unused-qc-output"),
        (
            &["fix", "show.nsubs", "fixed.nsubs", "--accept-risk"],
            "fixed.nsubs",
        ),
        (
            &["preview", "song.json", "frame.png", "--at", "3.5"],
            "frame.png",
        ),
    ];
    for (args, unwritten) in cases {
        let js = run_js(&dir, args, &plan_env);
        let rust = run_rust(&dir, args, &plan_env);
        let js_plan = json_stdout(&js, &format!("旧 JS CLI 桌面计划 {args:?}"));
        let rust_plan = json_stdout(&rust, &format!("Rust CLI 桌面计划 {args:?}"));
        assert_eq!(rust_plan, js_plan, "{args:?} 的桌面计划必须一致");
        if unwritten != "unused-qc-output" {
            assert!(
                !dir.join(unwritten).exists(),
                "计划模式不得写出 {unwritten}"
            );
        }
    }

    for args in [
        &["render", "song.json", "no-env.mp4", "--audio", "song.wav"][..],
        &["qc", "show.nsubs"][..],
    ] {
        let js = run_js(&dir, args, &[]);
        let rust = run_rust(&dir, args, &[]);
        assert!(!js.success, "旧 JS CLI 无桌面环境运行 {args:?} 应失败");
        assert!(!rust.success, "Rust CLI 无桌面环境运行 {args:?} 应失败");
    }
    assert!(!dir.join("no-env.mp4").exists());
}

#[test]
fn file_edit_rejects_undo_and_redo_atomically() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().canonicalize().unwrap();
    seed_fixture(&dir);
    let input_before = fs::read(dir.join("song.json")).unwrap();

    let batches = [
        (
            "undo",
            json!([{ "op": "shift", "ms": 100 }, { "op": "undo" }]),
        ),
        (
            "redo",
            json!([{ "op": "shift", "ms": 100 }, { "op": "redo" }]),
        ),
        (
            "mixed",
            json!([
                { "op": "shift", "ms": 100 },
                { "op": "undo" },
                { "op": "redo" }
            ]),
        ),
    ];
    for (name, batch) in batches {
        let ops = format!("forbidden-{name}.json");
        fs::write(dir.join(&ops), serde_json::to_string(&batch).unwrap()).unwrap();
        for (runtime, runner) in [
            (
                "旧 JS CLI",
                run_js as fn(&Path, &[&str], &[(&str, &str)]) -> Run,
            ),
            (
                "Rust CLI",
                run_rust as fn(&Path, &[&str], &[(&str, &str)]) -> Run,
            ),
        ] {
            let out = format!("forbidden-{name}-{}.json", runtime.replace(' ', "-"));
            let result = runner(&dir, &["edit", "song.json", &out, "--ops", &ops], &[]);
            assert!(
                !result.success,
                "{runtime} 文件编辑必须拒绝 `{name}` 批次\nstdout={}\nstderr={}",
                result.stdout, result.stderr
            );
            assert!(
                !dir.join(&out).exists(),
                "{runtime} 被拒绝的 `{name}` 批次不得创建输出文件"
            );
            assert_eq!(
                fs::read(dir.join("song.json")).unwrap(),
                input_before,
                "{runtime} 被拒绝的 `{name}` 批次不得修改输入工程"
            );
        }
    }
}
