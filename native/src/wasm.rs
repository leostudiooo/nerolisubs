// The caller owns the input buffer until run(), and copies the result before free().
use crate::{edit, R};
use serde_json::{json, Value};

#[no_mangle]
pub extern "C" fn allocate(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

fn execute(input: &[u8]) -> R<Value> {
    let request: Value = serde_json::from_slice(input).map_err(|e| e.to_string())?;
    let duration = request["duration"].as_i64().unwrap_or_default();
    let empty = request["allowEmpty"] == true;
    if request["operations"].is_null() {
        return edit::validate(&request["state"]["cues"], duration, empty);
    }
    edit::transform_with_options(&request["state"], &request["operations"], duration, empty)
}

#[no_mangle]
pub unsafe extern "C" fn run(ptr: *mut u8, len: usize) -> u64 {
    let input = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len));
    let response = match execute(&input) {
        Ok(value) => json!({"value":value}),
        Err(error) => json!({"error":error}),
    };
    let output = serde_json::to_vec(&response).unwrap().into_boxed_slice();
    let len = output.len() as u64;
    ((Box::into_raw(output).cast::<u8>() as u64) << 32) | len
}
