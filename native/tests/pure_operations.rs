use nerolisubs_core::edit;
use serde_json::{json, Value};

fn document() -> Value {
    json!({
        "cues": [
            {
                "type": "lyric",
                "start": 0,
                "end": 1000,
                "lines": [{ "zh": "甲" }]
            },
            {
                "type": "lyric",
                "start": 1000,
                "end": 2000,
                "lines": [{ "zh": "乙" }]
            }
        ],
        "editor": {
            "draft": "",
            "joins": [],
            "mode": "zh",
            "limit": 5
        }
    })
}

#[test]
fn failed_batch_leaves_input_document_unchanged() {
    let input = document();
    let original = input.clone();
    let operations = json!([
        { "op": "retime", "index": 0, "start": 100, "end": 800 },
        { "op": "remove", "index": 99 }
    ]);

    let error =
        edit::apply(&input, &operations).expect_err("第二批操作无效时纯操作核心必须返回错误");
    assert!(!error.is_empty(), "错误信息必须清晰可读");
    assert_eq!(input, original, "失败的纯操作批次不得修改输入文档");
}

#[test]
fn successful_batch_returns_new_document_without_changing_input() {
    let input = document();
    let original = input.clone();
    let operations = json!([
        { "op": "shift", "ms": 250 },
        { "op": "retime", "index": 0, "start": 500, "end": 900 }
    ]);

    let output = edit::apply(&input, &operations).expect("合法的纯操作批次应返回转换后的文档");

    assert_eq!(input, original, "成功的纯操作批次也不得原地修改输入文档");
    assert_ne!(output, input, "纯操作核心必须返回转换后的新文档");
}
