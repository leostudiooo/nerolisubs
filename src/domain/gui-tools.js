import { operations } from "./commands.js";
export const GUI_MCP_SERVER_NAME = "nerolisubs-gui";
export const GUI_TOOL_PREFIX = "gui_";

const index = {
  type: "integer",
  minimum: 0,
  description: "Zero-based integer index. Times are integer milliseconds.",
};
const page = {
  offset: {
    ...index,
    description: "Zero-based item offset. Defaults to 0.",
  },
  limit: {
    ...index,
    minimum: 1,
    maximum: 100,
    description: "Page size from 1 to 100. Defaults to 25.",
  },
  search: {
    type: "string",
    description: "Optional case-insensitive substring filter.",
  },
};
const batch = {
  ...operations,
  maxItems: 100,
  description:
    "Ordered operation batch for the current GUI session. Times are integer milliseconds and indices are zero-based. Undo and redo belong to the GUI and are invalid operations. A successful apply records one GUI undo checkpoint, clears redo, and marks the project unsaved. Any failure leaves the GUI document, history, and saved state unchanged. GUI MCP never writes project files.",
};
const edit = {
  id: {
    type: "string",
    description:
      "GUI session id returned by gui_read_project or gui_plan_operations. A different id is stale.",
  },
  revision: {
    type: "integer",
    minimum: 0,
    description:
      "Current GUI revision returned by gui_read_project or gui_plan_operations. A stale revision fails with STALE_GUI_REVISION and changes nothing.",
  },
  operations: batch,
};

function tool(
  name,
  description,
  properties = {},
  required = [],
  readOnly = true,
) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
    annotations: { readOnlyHint: readOnly, openWorldHint: false },
  };
}

export const guiTools = [
  tool(
    "gui_read_project",
    "Read the currently open NeroliSubs GUI project summary, session id, revision, metadata, playback position, selection, and unsaved status. This is a GUI read: it does not change the GUI document, undo history, redo branch, or saved state, and it never writes project files. On failure, the GUI state remains unchanged. Use file_inspect_project for offline file inspection without connecting to the GUI.",
  ),
  tool(
    "gui_read_cues",
    "Read a paginated list of cues and titles from the currently open NeroliSubs GUI project. This is a GUI read: it does not change the GUI document, undo history, redo branch, or saved state, and it never writes project files. On failure, the GUI state remains unchanged. Use file_inspect_project for offline file inspection without connecting to the GUI.",
    page,
  ),
  tool(
    "gui_read_draft",
    "Read a paginated list of untimed draft groups from the currently open NeroliSubs GUI project. Returned indices are for gui_plan_operations and gui_apply_operations draft operations. This is a GUI read: it does not change the GUI document, undo history, redo branch, or saved state, and it never writes project files. On failure, the GUI state remains unchanged. Use file_inspect_project for offline file inspection without connecting to the GUI.",
    page,
  ),
  tool(
    "gui_read_quality",
    "Read the import-time audio quality report from the currently open NeroliSubs GUI project. This is a GUI read: it does not change the GUI document, undo history, redo branch, or saved state, and it never writes project files. On failure, the GUI state remains unchanged. Use file_inspect_project for offline file inspection without connecting to the GUI.",
  ),
  tool(
    "gui_plan_operations",
    "Validate and simulate an ordered batch of operations against the currently open NeroliSubs GUI project without changing it. This is a GUI preview: it does not change the GUI document, undo history, redo branch, or saved state, and it never writes project files. If any operation fails, nothing changes. Use file_transform_project for offline file processing without affecting the GUI.",
    edit,
    Object.keys(edit),
  ),
  tool(
    "gui_apply_operations",
    "Apply an ordered batch of operations to the currently open NeroliSubs GUI project. This is a GUI mutation. The GUI session executes the batch, records one undo checkpoint, clears the redo branch, updates the current document, and marks the project unsaved. The GUI does not save the file automatically. The batch is atomic. If one operation fails, the GUI document and its history remain unchanged. Use file_transform_project for offline file processing without affecting the GUI.",
    edit,
    Object.keys(edit),
    false,
  ),
  tool(
    "gui_read_frame",
    "Read the actual rendered subtitle frame and overflow diagnostics for a time in the currently open NeroliSubs GUI project. Omit at to use the current playhead. This is a GUI read: it does not change the GUI document, undo history, redo branch, or saved state, and it never writes project files. On failure, the GUI state remains unchanged. Use file_inspect_project for offline file inspection without connecting to the GUI.",
    {
      at: {
        ...index,
        description:
          "Frame time in integer milliseconds. Defaults to the current GUI playhead.",
      },
    },
  ),
];
