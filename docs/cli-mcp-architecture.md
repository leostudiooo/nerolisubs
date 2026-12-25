# NeroliSubs CLI and MCP Architecture

## Purpose

NeroliSubs has two different automation use cases. File automation processes projects in batches. GUI collaboration sends editing operations into the currently open editor. They share document and editing rules, but they have different state owners and different mutation semantics.

The system exposes two MCP servers with separate tool contracts.

## State ownership

### File MCP

The input and output files are the state source.

```text
input file -> read -> clone -> validate and transform -> atomic output file
```

File MCP does not connect to a GUI session. It has no undo history, redo history, playback state, selection state, or dirty state. A failed batch leaves the input and output paths unchanged.

### GUI MCP

The GUI `Session` is the state source.

```text
MCP request -> GUI Session -> current document -> GUI history and dirty state
```

GUI MCP does not read or write the project file directly. It submits operations to the same session used by mouse, keyboard, and internal commands. A successful MCP batch becomes one GUI history entry, clears the redo branch, changes the current document, and marks the project unsaved. GUI MCP never saves automatically.

## Server contracts

### File MCP

Recommended tools:

- `file_inspect_project`
- `file_transform_project`
- `file_convert_subtitles`
- `file_check_project`
- `file_extract_asset`

`file_transform_project` reads an input path, applies an ordered operation batch to a cloned document, and writes a new output path atomically. The input path must remain unchanged unless `in_place` is explicitly true. `undo` and `redo` are invalid operations.

A missing output path means read-only operation. An existing output path must be explicitly replaceable. The server may be used without a GUI and may be composed by scripts or other MCP clients.

### GUI MCP

Recommended tools:

- `gui_read_project`
- `gui_read_cues`
- `gui_read_draft`
- `gui_read_quality`
- `gui_plan_operations`
- `gui_apply_operations`
- `gui_read_frame`

`gui_plan_operations` validates and simulates a batch without changing the document, history, redo branch, or saved state.

`gui_apply_operations` requires the current GUI revision. The GUI applies the whole batch atomically. A stale revision is rejected. The operation source is recorded as `mcp` for diagnostics, while history remains owned by the GUI.

## Operation model

The shared pure operation core has this shape:

```ts
transform(document, operations, options) -> document | error
```

It does not own undo or redo. It does not read files. It does not save files. It does not know whether the caller is CLI, File MCP, GUI, or another adapter.

GUI history wraps the pure core:

```ts
before = session.document
next = transform(before, operations)
session.history.push(before)
session.document = next
session.saved = false
```

File processing wraps the same core with file I/O:

```ts
input = read(inputPath)
output = transform(input, operations)
writeAtomically(outputPath, output)
```

## Tool descriptions

Every tool description must state:

1. what state it reads
2. what state it changes
3. whether it writes a file
4. whether it enters GUI history
5. whether it changes GUI saved state
6. what remains unchanged on failure
7. which tool to use for the other mode

Descriptions are part of the tool contract. Schemas must repeat important constraints in parameter descriptions. Runtime validation must enforce every safety rule because an agent may misunderstand or ignore prose.

### File transform description

> Read a NeroliSubs project or subtitle file, apply all operations as one atomic batch, and write the result to `output_path`. This is offline file processing. It does not connect to or modify a GUI session. It does not provide undo or redo. The input file is never modified unless `in_place` is explicitly true. If any operation is invalid, no output file is created or replaced. Use `gui_apply_operations` when the currently open GUI project should change.

### GUI apply description

> Apply an ordered batch of operations to the currently open NeroliSubs GUI project. This is a GUI mutation. The GUI session executes the batch, records one undo checkpoint, clears the redo branch, updates the current document, and marks the project unsaved. The GUI does not save the file automatically. The batch is atomic. If one operation fails, the GUI document and its history remain unchanged. Use `file_transform_project` for offline file processing without affecting the GUI.

## Revision and concurrency

File MCP uses file identity and atomic replacement. It does not maintain an editor revision.

GUI MCP uses the GUI session revision. Every mutating request includes the revision returned by `gui_read_project` or `gui_plan_operations`. If the revision is stale, the request fails with `STALE_GUI_REVISION` and does not alter the document or history.

Human GUI input and GUI MCP input enter one serialized session queue. Each accepted batch is one history entry. A GUI save operation only saves the current session document and never saves a hidden MCP copy.

## Transport

The two servers are subcommands of the same NeroliSubs executable as the GUI and CLI. The contract and state ownership remain separate even though they share a binary.

Suggested entry points:

```text
nerolisubs mcp-file
nerolisubs mcp-gui SESSION_DIRECTORY
```

The existing temporary-directory bridge may remain as the transport for GUI MCP. It must not become a second state store. The GUI session remains authoritative.

## Build and verification

Cargo builds one Tauri executable containing the CLI and MCP dispatch plus the GUI. File MCP runs directly without starting the GUI. GUI MCP runs as an MCP child process and connects to the authoritative GUI session through the temporary-directory bridge. The GUI loads the same Rust edit and timeline validation functions through a wasm32-unknown-unknown build. GUI metadata and media stay outside the Wasm call. The JS format and archive adapters still run in the GUI.

Install the wasm32-unknown-unknown target with rustup. Run pnpm test to generate the Wasm module and exercise the GUI, then cargo test --locked --manifest-path native/Cargo.toml to compare CLI output, extracted bytes, and desktop job plans. The four media jobs require the desktop host for execution.
