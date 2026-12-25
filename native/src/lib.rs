pub type R<T> = Result<T, String>;
pub mod archive;
#[cfg(not(target_arch = "wasm32"))]
pub mod cli;
#[cfg(not(target_arch = "wasm32"))]
pub mod commands;
#[cfg(not(target_arch = "wasm32"))]
mod convert;
pub mod edit;
#[cfg(not(target_arch = "wasm32"))]
pub mod file_commands;
#[cfg(not(target_arch = "wasm32"))]
pub mod file_mcp;
pub mod formats;
#[cfg(not(target_arch = "wasm32"))]
pub mod mcp;
#[cfg(not(target_arch = "wasm32"))]
mod project;
#[cfg(target_arch = "wasm32")]
mod wasm;
