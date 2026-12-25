<script setup>
import {
  ref,
  computed,
  shallowRef,
  onMounted,
  onUnmounted,
  nextTick,
} from "vue";
import {
  TriangleAlert,
  CircleAlert,
  AudioLines,
  Download,
  Save,
  MonitorDown,
  Settings2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Plus,
  Minus,
  Trash2,
  Pencil,
  BoxSelect,
  Check,
  CircleHelp,
  ChevronDown,
  GripVertical,
  X,
} from "lucide-vue-next";
import DesktopDownloads from "./DesktopDownloads.vue";
import AgentPanel from "./AgentPanel.vue";
import { useAgent } from "./agent.js";
import {
  checkAudioSize,
  checkSourceAudioSize,
  maxWorkingAudioBytes,
} from "./domain/audioLimits.js";
import { packProject, readArchive } from "./archive.js";
import Intro from "./Intro.vue";
import { useUiFont } from "./ui-font";

import { useUpdates } from "./updates";
const { desktop, current, update, check, checking, status, openGitHub } =
  useUpdates();
import Timeline from "./Timeline.vue";
import { parse, serialize, draftModel, stamp, ms, body, pad } from "./formats";
const defaults = {
  sourceVariant: "auto",
  fontVariant: "sc",
  layout: "portrait",
  audio: "",
  output: "./output/song.mp4",
  title: "",
};
const meta = ref({ ...defaults }),
  mode = ref("auto"),
  limit = ref(5),
  tab = ref("稿"),
  editing = ref(true);
const cues = ref([]),
  selected = ref(),
  editingCue = ref(null),
  draft = ref(""),
  pending = ref(),
  timelineTool = ref("range"),
  zoom = ref(75),
  rate = ref(1);
const pointer = ref({ x: innerWidth / 2, y: innerHeight / 2 });
const audio = new Audio(),
  peaks = shallowRef(),
  now = ref(0),
  total = ref(0),
  playing = ref(false),
  name = ref(""),
  busy = ref(false);
const input = ref(),
  timeline = ref(),
  fileMenu = ref(false),
  qcOpen = ref(false),
  addMenu = ref(false),
  addTarget = ref(),
  modal = ref(""),
  toast = ref(""),
  over = ref(false),
  notice = ref(false);
const introKey = "nerolisubs.intro.v1";
const introActive = ref(false);
let introBackup;
const demoPhase = ref("");
function openIntro() {
  if (
    checkingFile.value ||
    busy.value ||
    fileBusy.value ||
    rendering.value !== null
  )
    return;
  finish();
  audio.pause();
  modal.value = "";
  if (!introActive.value) {
    introBackup = {
      cues: cues.value,
      scroll: timeline.value?.$el.scrollLeft ?? 0,
      zoom: zoom.value,
      draft: draft.value,
      joins: [...joins.value],
      mode: mode.value,
      limit: limit.value,
      meta: JSON.parse(JSON.stringify(meta.value)),
      total: total.value,
      peaks: peaks.value,
      now: now.value,
      name: name.value,
      tab: tab.value,
      view: view.value,
      followTime: followTime.value,
      anchor: anchor.value,
      chosen: [...chosen.value],
      selected: selected.value,
      editing: editing.value,
    };
    cues.value = [];
    draft.value = "";
    joins.value = [];
    mode.value = "en-zh";
    meta.value = { ...defaults };
    total.value = 0;
    peaks.value = null;

    zoom.value = innerWidth / 14;
    now.value = 0;
    name.value = "";
    tab.value = "稿";
    view.value = "time";
    chosen.value = [];
    selected.value = null;
    editingCue.value = null;
    editing.value = true;
    introActive.value = true;
  }
  try {
    localStorage.setItem(introKey, "seen");
  } catch {}
}
const song = [
  {
    type: "title",
    titleEn: "The Last Train",
    titleZh: "末班车",
    start: 0,
    end: 4100,
  },
  {
    type: "lyric",
    start: 4100,
    end: 7300,
    lines: [
      { en: "Keep the porch light on", zh: "为我留一盏灯" },
      { en: "Till I come home", zh: "等我回家" },
    ],
  },
  {
    type: "lyric",
    start: 7300,
    end: 9500,
    lines: [{ en: "Let the last train roll", zh: "让末班车驶过" }],
  },
  {
    type: "lyric",
    start: 10800,
    end: 13100,
    lines: [{ en: "I’ll walk the river road", zh: "我沿河走回家" }],
  },
];
import { waveform } from "./waveform";
let music;
function musicPeaks() {
  const data = new Float32Array(14 * 24000);
  const melody = [
    48, 55, 60, 64, 62, 55, 53, 60, 65, 69, 67, 64, 62, 60, 55, 59, 62, 67, 64,
    55, 50, 57, 60, 64, 62, 60, 48,
  ];
  melody.forEach((note, i) => {
    const start = i * 12000 + Math.round(700 * Math.sin(i * 17));
    const amp =
      (i < 8 || i === 19 || i === 20 ? 0.14 : 0.36) *
      (1 + 0.28 * Math.cos(i * 13));
    for (let j = 0; j < 36000 && start + j < data.length; j++) {
      const t = j / 24000,
        x = t * 2 * Math.PI * 440 * 2 ** ((note - 69) / 12);
      data[start + j] +=
        amp *
        Math.min(1, t * 90) *
        Math.exp(-t * (2 + (i % 4))) *
        (Math.sin(x) + 0.45 * Math.sin(2.003 * x) + 0.24 * Math.cos(0.501 * x));
    }
  });
  return waveform([data], 24000);
}
function introTime({ id, time }) {
  if (!introActive.value) return;
  zoom.value = innerWidth / 14;
  now.value = time;
  if (demoPhase.value === id) return;
  demoPhase.value = id;
  modal.value = id === "mp4" ? "导出" : "";
  const empty = id === "file";
  total.value = empty ? 0 : 14000;
  name.value = empty ? "" : "末班车.wav";
  peaks.value = empty ? null : (music ??= musicPeaks());
  const grouping = ["first", "both", "group"].includes(id);
  const typing = ["file", "title", "paste", "done"].includes(id);
  const drawing = ["j", "k", "drag"].includes(id);
  const complete = ["drop", "export", "mp4"].includes(id);
  const count = empty
    ? 0
    : complete
      ? song.length
      : id === "k"
        ? 2
        : ["gap", "aim", "drag"].includes(id)
          ? 3
          : 1;
  cues.value = song.slice(0, count);
  draft.value =
    empty || id === "title" ? "" : song.slice(count).map(body).join("\n\n");
  joins.value =
    count === 1 && !["first", "both", "paste", "done"].includes(id) ? [1] : [];
  editing.value = typing;
  tab.value = complete ? "轴" : "稿";
  followTime.value = !grouping;
  view.value = grouping ? "稿" : "time";
  chosen.value = grouping ? (id === "both" ? [0, 1] : [0]) : [];
  pending.value = drawing
    ? {
        start: song[count].start,
        key: id === "drag" ? "drag" : "Key" + id.toUpperCase(),
        text: body(song[count]),
      }
    : null;
}
function closeIntro() {
  demoPhase.value = "";
  modal.value = "";
  pending.value = null;
  if (!introBackup) return;
  const b = introBackup;
  introBackup = null;

  zoom.value = b.zoom;
  cues.value = b.cues;
  draft.value = b.draft;
  joins.value = b.joins;
  mode.value = b.mode;
  limit.value = b.limit;
  meta.value = b.meta;
  total.value = b.total;
  peaks.value = b.peaks;
  now.value = b.now;
  name.value = b.name;
  tab.value = b.tab;
  view.value = b.view;
  followTime.value = b.followTime;
  anchor.value = b.anchor;
  chosen.value = b.chosen;
  selected.value = b.selected;
  editingCue.value = null;
  editing.value = b.editing;
  introActive.value = false;
  nextTick(() => {
    if (timeline.value) timeline.value.$el.scrollLeft = b.scroll;
  });
}
onMounted(() => {
  try {
    if (!localStorage.getItem(introKey)) openIntro();
  } catch {}
});
const past = ref([]),
  future = ref([]);
const leftWidth = ref(
  Number(sessionStorage.getItem("neroli-left-width")) || 390,
);
const timelineHeight = ref(
  Math.max(
    178,
    Number(sessionStorage.getItem("neroli-timeline-height")) || 268,
  ),
);
const resizing = ref("");
function startResize(kind, event) {
  event.preventDefault();
  resizing.value = kind;
  document.body.classList.add("resizing");
}
function moveResize(event) {
  if (!resizing.value) return;
  if (resizing.value === "columns") {
    leftWidth.value = Math.max(240, Math.min(580, event.clientX - 16));
    sessionStorage.setItem("neroli-left-width", leftWidth.value);
  } else {
    timelineHeight.value = Math.max(
      178,
      Math.min(window.innerHeight * 0.55, window.innerHeight - event.clientY),
    );
    sessionStorage.setItem("neroli-timeline-height", timelineHeight.value);
  }
}
function stopResize() {
  resizing.value = "";
  document.body.classList.remove("resizing");
}

const joins = ref([]),
  chosen = ref([]),
  anchor = ref(0),
  view = ref("time"),
  followTime = ref(true);
const draftState = computed(() => draftModel(draft.value, mode.value));
const units = computed(() => draftState.value.units);
const groups = computed(() => draftGroups(units.value, joins.value));
const rows = computed(() => groups.value.map((g) => g.parts.join("\n")));
const draftLines = (g) => pairGroup(g, mode.value);
const characters = computed(() =>
  projectCharacters(cues.value, meta.value, groups.value.flatMap(draftLines)),
);
const unifiedUi = useUiFont(characters);
const fontBatch = shallowRef();
function prepareProjectFonts() {
  const batch = projectFonts(characters.value);
  fontBatch.value = batch.catch(() => {
    if (batch === currentBatch) progress.failed = true;
    return new Set();
  });
  currentBatch = batch;
}
let currentBatch;
observeProject(characters, prepareProjectFonts, { immediate: true });
function retryFonts() {
  if (progress.failed) prepareProjectFonts();
}
const preview = computed(() => {
  if (pending.value && groups.value.length)
    return [{ type: "lyric", lines: draftLines(groups.value[0]) }];
  if (followTime.value || view.value === "time") return active.value;
  if (view.value === "稿")
    return chosen.value
      .map((i) => groups.value[i])
      .filter(Boolean)
      .map((g) => ({ type: "lyric", lines: draftLines(g) }));
  return chosen.value.map((i) => cues.value[i]).filter(Boolean);
});
const overDrawingArea = ref(false);
const pencilHint = computed(
  () =>
    timelineTool.value === "draw" &&
    overDrawingArea.value &&
    !pending.value &&
    !modal.value &&
    !introActive.value,
);
const nextCueText = computed(() =>
  pending.value ? rows.value[1] : pencilHint.value ? rows.value[0] : "",
);
const nextCueStyle = computed(() => {
  const styleInfo = nextCueText.value ? 300 : 0;
  const x = Math.max(
    8,
    Math.min(innerWidth - styleInfo - 8, pointer.value.x + 18),
  );
  if (pencilHint.value)
    return {
      left:
        Math.max(8, Math.min(innerWidth - 308, pointer.value.x - 12)) + "px",
      bottom: innerHeight - pointer.value.y + 14 + "px",
    };
  const y = Math.max(8, Math.min(innerHeight - 120, pointer.value.y + 18));
  return { left: x + "px", top: y + "px" };
});
// Playback changes the preview without changing the target of edit commands.
function timelineFocus() {
  followTime.value = true;
}
// Scrubbing changes the shortcut target without discarding the draft selection.
let timelineTarget = false;
function selectRow(owner, index) {
  timelineTarget = owner === "轴";
  const size = owner === "稿" ? rows.value.length : cues.value.length;
  const valid = index >= 0 && index < size;
  view.value = valid ? owner : "time";
  chosen.value = valid ? [index] : [];
  anchor.value = valid ? index : 0;
  selected.value = valid && owner === "轴" ? cues.value[index] : null;
}
const listSelection = computed(() =>
  view.value === tab.value ? chosen.value : [],
);
const canGroup = computed(() => {
  const ids = listSelection.value;
  return (
    ids.length > 1 &&
    ids.at(-1) - ids[0] + 1 === ids.length &&
    (tab.value === "稿"
      ? !editing.value
      : ids.every((i) => cues.value[i]?.type === "lyric"))
  );
});
function pick(i, e = {}) {
  const current = listSelection.value;
  if (e.shiftKey && current.length) {
    const a = Math.min(i, anchor.value);
    chosen.value = Array.from(
      { length: Math.abs(i - anchor.value) + 1 },
      (_, k) => a + k,
    );
  } else {
    if (e.ctrlKey || e.metaKey) {
      const removing = current.includes(i);
      chosen.value = removing
        ? current.filter((n) => n !== i)
        : [...current, i].sort((a, b) => a - b);
      anchor.value = removing ? (chosen.value.at(-1) ?? 0) : i;
    } else {
      anchor.value = i;
      chosen.value = [i];
    }
  }
  followTime.value = false;
  timelineTarget = false;
  view.value = tab.value;
  selected.value = tab.value === "轴" ? cues.value[chosen.value.at(-1)] : null;
  if (editingCue.value && editingCue.value !== selected.value)
    editingCue.value = null;
}
function draftSelection(el) {
  if (document.activeElement !== el || el.value !== draft.value) return;
  const start = el.selectionStart,
    end = Math.max(start, el.selectionEnd - 1);
  const ids = [];
  for (const line of draftState.value.lines) {
    if (line.start <= end && line.end >= start) {
      const id = groups.value.findIndex(
        (g) => g.first <= line.unit && line.unit < g.first + g.parts.length,
      );
      if (id >= 0 && !ids.includes(id)) ids.push(id);
    }
  }
  chosen.value = ids;
  anchor.value = ids[0] ?? 0;
  followTime.value = false;
  view.value = "稿";
  selected.value = null;
}
function editDraft(e) {
  const old = units.value;
  draft.value = e.target.value;
  const fresh = units.value;
  if (old.length !== fresh.length) {
    let a = 0,
      b = 0;
    while (a < Math.min(old.length, fresh.length) && old[a] === fresh[a]) a++;
    while (
      b < Math.min(old.length, fresh.length) - a &&
      old.at(-1 - b) === fresh.at(-1 - b)
    )
      b++;
    joins.value = joins.value.flatMap((j) =>
      j < a ? [j] : j > old.length - b ? [j + fresh.length - old.length] : [],
    );
  }
  draftSelection(e.target);
}
import {
  applyEdits,
  workingReport,
  draftGroups,
  draftLines as pairGroup,
  execute,
  checkpoint,
  restore,
  cap as applyLimit,
} from "./core.js";
function groupSelection(split) {
  const ids = chosen.value;
  if (!ids.length || view.value === "time" || pending.value) return;
  if (!split && (ids.length < 2 || ids.at(-1) - ids[0] + 1 !== ids.length))
    return message("请选择相邻的多行");
  if (view.value === "稿") {
    const count = split
      ? groups.value
          .slice(ids[0], ids.at(-1) + 1)
          .reduce((total, group) => total + group.parts.length, 0)
      : 1;
    if (
      !runEdit({
        op: split ? "splitDraft" : "joinDraft",
        first: ids[0],
        last: ids.at(-1),
      })
    )
      return;
    nextTick(() => {
      const el = document.querySelector(".draft");
      if (el && el === document.activeElement && el.value === draft.value) {
        draftSelection(el);
        return;
      }
      const start = Math.min(ids[0], Math.max(0, groups.value.length - 1));
      pick(start);
      if (split && count > 1)
        pick(Math.min(start + count - 1, groups.value.length - 1), {
          shiftKey: true,
        });
    });
    return;
  }
  const list = ids.map((i) => cues.value[i]);
  if (list.some((c) => c.type !== "lyric"))
    return message("只能对普通字幕分组");
  save();
  const { cues: updated, replacements } = applyEdits(cues.value, [
    {
      op: split ? "split" : "group",
      first: ids[0],
      last: ids.at(-1),
    },
  ]);
  cues.value = updated;
  chosen.value = cues.value.flatMap((c, i) =>
    replacements.includes(toRaw(c)) ? [i] : [],
  );
  anchor.value = chosen.value[0];
  selected.value = cues.value[anchor.value];
}

const duration = computed(
  () => total.value || Math.max(30000, ...cues.value.map((c) => c.end)),
);
const active = computed(() =>
  cues.value.filter((c) => c.start <= now.value && now.value < c.end),
);
const modes = {
  auto: "自动识别",
  zh: "中文",
  en: "外文",
  "en-zh": "外文 + 中文",
  "zh-en": "中文 + 外文",
};
import { toRaw } from "vue";
import Stage from "./Stage.vue";
import {
  progress,
  projectCharacters,
  projectFonts,
  offlineFonts,
} from "./fonts";
const fontFiles = offlineFonts.state;
async function downloadAllFonts() {
  await offlineFonts.start();
  if (fontFiles.status === "complete") {
    retryFonts();
    message("全部字体已缓存");
  } else if (fontFiles.status === "error")
    message("字体下载未完成，请检查网络和存储空间后重试");
}
const fonts = {
  sc: "简体中文",
  tc: "台灣繁體",
  hc: "香港繁體",
};
const choices = (labels) =>
  Object.entries(labels).map(([value, title]) => ({ value, title }));
const languageItems = choices(modes);
const fontItems = choices(fonts);
const sourceFontItems = choices({
  auto: "自动识别",
  jp: "日语",
  kr: "韩语",
  ...fonts,
});
// Older projects use hk for the same Hong Kong glyphs.
function fontChoice(key) {
  return computed({
    get: () => (meta.value[key] === "hk" ? "hc" : meta.value[key]),
    set: (value) => {
      meta.value[key] = value;
    },
  });
}
const sourceFont = fontChoice("sourceVariant");
const translationFont = fontChoice("fontVariant");
const reportText = (value) =>
  String(value ?? "").replace(/\s*[\u30fb\u00b7\u2022]\s*/g, "，");
function message(s) {
  toast.value = s;
  notice.value = true;
}
function currentState() {
  return {
    cues: cues.value,
    meta: meta.value,
    editor: {
      draft: draft.value,
      joins: joins.value,
      mode: mode.value,
      limit: limit.value,
    },
  };
}
import { punchBoundaries, moveSelection } from "./domain/timeline.js";
import { removeDraftGroups } from "./domain/draft.js";
import { liveProject } from "./domain/live.js";
import { watch as observeProject } from "vue";
let editSource = "gui";
const session = liveProject({
  id:
    globalThis.crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),
  read: currentState,
  busy: () =>
    !!(
      checkingFile.value ||
      rendering.value !== null ||
      busy.value ||
      pending.value ||
      introActive.value ||
      fileBusy.value
    ),
  options: () => ({ duration: total.value, allowEmpty: true }),
  commit(result) {
    save();
    cues.value = result.cues;
    draft.value = result.editor.draft;
    joins.value = result.editor.joins;
    selectRow(tab.value, -1);
    editingCue.value = null;
    timelineFocus();
  },
});
// GUI MCP is an adapter over the same session. It never owns document state;
// successful applies still commit through session.apply and the GUI undo stack.
const guiMcpSession = {
  snapshot: session.snapshot,
  version: session.version,
  changed: session.changed,
  apply(args, preview = false) {
    if (preview) return session.apply(args, true);
    const previous = editSource;
    editSource = "mcp";
    try {
      return session.apply(args);
    } finally {
      editSource = previous;
    }
  },
};
const agent = useAgent(guiMcpSession, currentState, () => ({
  duration: total.value,
  playhead: now.value,
  playing: playing.value,
  dirty: unsaved.value,
  selection: {
    view: view.value,
    indices: [...chosen.value],
    cue: cues.value.indexOf(selected.value),
  },
  quality: quality.value,
}));
defineExpose({ readProject: session.snapshot, editProject: session.apply });
function save() {
  checkpoint(past.value, future.value, currentState());
  const checkpointEntry = past.value.at(-1);
  if (checkpointEntry) checkpointEntry.source = editSource;
}
function runEdit(action, source = cues.value) {
  try {
    const result = execute({ ...currentState(), cues: source }, [action], {
      allowEmpty: true,
      duration: total.value,
    });
    save();
    cues.value = result.cues;
    draft.value = result.editor.draft;
    joins.value = result.editor.joins;
    return true;
  } catch (e) {
    message(e.cause?.message || e.message);
    return false;
  }
}
function undo(from, to) {
  if (!from.length) return;
  pending.value = null;
  const {
    cues: items,
    editor: data,
    meta: settings,
  } = restore(from, to, currentState());
  cues.value = items;
  draft.value = data.draft;
  joins.value = data.joins;
  timelineFocus();
  settings.audio = meta.value.audio;
  if (mediaFile) settings.audioType = mediaFile.type;
  else delete settings.audioType;
  meta.value = settings;
  mode.value = data.mode;
  limit.value = data.limit;
  selectRow(tab.value, -1);
  editingCue.value = null;
  editing.value = !draft.value;
}
function insert(c) {
  if (!runEdit({ op: "insert", cue: c })) return;
  selectRow("轴", cues.value.indexOf(c));
  editingCue.value = null;
  nextTick(() =>
    document
      .querySelector(".item.current")
      ?.scrollIntoView({ block: "nearest" }),
  );
  return true;
}
function create(start, end, index = 0, live = false) {
  if (end - start < 50) return message("字幕至少需要 50 毫秒");
  timelineFocus();
  editingCue.value = null;
  if (groups.value[index]) {
    const source = live ? punchBoundaries(cues.value, start, end) : cues.value;
    const previous = new Set(source.map(toRaw));
    if (!runEdit({ op: "timeDraft", start, end, index }, source)) return;
    if (tab.value === "稿") selectRow("稿", 0);
    else
      selectRow(
        "轴",
        cues.value.findIndex((c) => !previous.has(toRaw(c))),
      );
  } else {
    insert({ type: "lyric", start, end, lines: [{ zh: "", en: "" }] });
    tab.value = "轴";
    if (selected.value) openCueEditor(selected.value);
  }
}
function add(t = now.value, i = 0) {
  create(t, Math.min(t + 3000, duration.value), i);
}
function pageEnd(start) {
  return Math.min(
    start + 3000,
    duration.value,
    cues.value.find((c) => c.end > start)?.start ?? Infinity,
  );
}
function openInsertMenu(time, x, y) {
  audio.pause();
  closeCueEditor();
  seek(time);
  addTarget.value = [x, y];
  addMenu.value = true;
}
async function insertPage(type) {
  const start = now.value;
  const end = pageEnd(start);
  if (end <= start) return message("请把播放头移到空白时段");
  if (type === "lyric" && end - start < 50)
    return message("字幕至少需要 50 毫秒");
  audio.pause();
  timelineFocus();
  tab.value = "轴";
  const cue = { type, start, end };
  if (type === "title")
    Object.assign(cue, { titleEn: "", titleZh: "", show: "", cast: "" });
  else cue.lines = type === "lyric" ? [{ zh: "", en: "" }] : [];
  if (!insert(cue) || type === "blank") return;
  openCueEditor(selected.value);
  await nextTick();
  const label = type === "title" ? "中文标题" : "中文";
  document
    .querySelector(`.cue-editor textarea[placeholder="${label}"]`)
    ?.focus();
}
function moveSelected(ids, delta) {
  if (
    view.value !== "轴" ||
    ids.size !== chosen.value.length ||
    !chosen.value.every((i) => ids.has(i))
  )
    return;
  const next = moveSelection(cues.value, ids, delta, duration.value);
  if (next === cues.value) return;
  const index = cues.value.indexOf(selected.value);
  save();
  cues.value = next;
  selected.value = cues.value[index];
  closeCueEditor();
}
function resize(c, start, end) {
  if (
    !Number.isFinite(start + end) ||
    start < 0 ||
    end - start < 1 ||
    end > duration.value
  )
    return message("请检查起止时间");
  const old = new Set(cues.value);
  const wasEditing = editingCue.value === c;
  if (!runEdit({ op: "retime", index: cues.value.indexOf(c), start, end }))
    return;
  const next = cues.value.find((item) => !old.has(item));
  if (selected.value === c) selected.value = next;
  if (wasEditing) editingCue.value = next;
  if (view.value === "轴" && selected.value)
    selectRow("轴", cues.value.indexOf(selected.value));
}
function remove(target) {
  if (pending.value) return;
  const owner = target ? "轴" : view.value;
  const ids = target ? [cues.value.indexOf(target)] : chosen.value;
  if (
    owner === "time" ||
    (owner === "稿" && editing.value) ||
    !ids.length ||
    ids[0] < 0
  )
    return;
  const deleting = new Set(ids);
  if (owner === "稿") {
    const next = removeDraftGroups(currentState().editor, deleting);
    save();
    draft.value = next.draft;
    joins.value = next.joins;
  } else {
    save();
    cues.value = cues.value.filter((_, i) => !deleting.has(i));
  }
  editingCue.value = null;
  const count = owner === "稿" ? rows.value.length : cues.value.length;
  selectRow(owner, Math.min(ids[0], count - 1));
  nextTick(() =>
    document
      .querySelector(".item.current")
      ?.scrollIntoView({ block: "nearest" }),
  );
}
function openCueEditor(c) {
  if (!c) return;
  selectRow("轴", cues.value.indexOf(c));
  editingCue.value = c;
}
function closeCueEditor() {
  editingCue.value = null;
}
function cap() {
  limit.value = applyLimit(cues.value, total.value, limit.value);
}
function seek(t) {
  now.value = Math.max(0, Math.min(t, duration.value));
  if (total.value) audio.currentTime = now.value / 1000;
  timeline.value.reveal(now.value);
}
function select(c) {
  selectRow("轴", cues.value.indexOf(c));
  seek(c.start);
}
function selectRange(ids) {
  if (!ids.length) return;
  followTime.value = false;
  tab.value = view.value = "轴";
  chosen.value = ids;
  anchor.value = ids[0];
  selected.value = cues.value[ids[0]];
  nextTick(() =>
    document
      .querySelector(".item.current")
      ?.scrollIntoView({ block: "nearest" }),
  );
}
function toggleSelection(c) {
  const index = cues.value.indexOf(c);
  if (index < 0) return;
  closeCueEditor();
  tab.value = "轴";
  pick(index, { metaKey: true });
}
function extendSelection(c) {
  const index = cues.value.indexOf(c);
  if (index < 0) return;
  closeCueEditor();
  if (view.value !== "轴" || !chosen.value.length) {
    const previous = cues.value.indexOf(selected.value);
    anchor.value = previous < 0 ? index : previous;
    chosen.value = [anchor.value];
  }
  tab.value = view.value = "轴";
  pick(index, { shiftKey: true });
  nextTick(() =>
    document
      .querySelectorAll("button.item")
      [index]?.scrollIntoView({ block: "nearest" }),
  );
}
function timelineSelect(c) {
  selectRow("轴", cues.value.indexOf(c));
  if (editingCue.value && editingCue.value !== c) editingCue.value = null;
}
function skip(dir) {
  const list = cues.value.map((c) => c.start);
  seek(
    dir > 0
      ? (list.find((t) => t > now.value + 20) ?? duration.value)
      : (list.reverse().find((t) => t < now.value - 20) ?? 0),
  );
}
let frame;
function sync() {
  if (introActive.value) return;
  now.value = Math.round(audio.currentTime * 1000);
  if (!audio.paused) frame = requestAnimationFrame(sync);
}
audio.onplay = () => {
  playing.value = true;
  sync();
};
audio.onpause = () => {
  playing.value = false;
  cancelAnimationFrame(frame);
  sync();
  finish();
  commitReady();
};
async function toggle() {
  if (!total.value) return input.value.click();
  if (!audio.paused) return audio.pause();
  audio.playbackRate = rate.value;
  try {
    await audio.play();
  } catch {
    message("音频无法播放，请换用 WAV 或 MP3");
  }
}
async function prepareAudio(file, signal) {
  const ctx = new OfflineAudioContext(1, 1, 48000);
  const decoded = await ctx
    .decodeAudioData(await file.arrayBuffer())
    .catch(() => {
      throw Error(
        file.name + " 解码失败，请检查文件是否损坏或浏览器是否支持该编码",
      );
    });
  if (!decoded.length) throw Error("音频为空");
  signal?.throwIfAborted();
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) =>
    decoded.getChannelData(i),
  );
  const worker = new Worker(new URL("./waveform.worker.js", import.meta.url), {
    type: "module",
  });
  let abort;
  const wave = await new Promise((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal?.addEventListener("abort", abort);
    worker.onmessage = ({ data }) => resolve(data);
    worker.onerror = (event) => reject(Error(event.message || "波形生成失败"));
    worker.postMessage(
      { channels, rate: decoded.sampleRate },
      channels.map((channel) => channel.buffer),
    );
  }).finally(() => {
    signal?.removeEventListener("abort", abort);
    worker.terminate();
  });
  return { file, wave, duration: Math.round(decoded.duration * 1000) };
}
let replacedDuration = 0;
function clearAudio() {
  resetSourceNotice();
  pending.value = null;
  audio.pause();
  cancelAnimationFrame(frame);
  playing.value = false;
  if (audio.src) URL.revokeObjectURL(audio.src);
  audio.removeAttribute("src");
  audio.load();
  mediaFile = null;
  peaks.value = quality.value = null;
  name.value = "";
  total.value = now.value = 0;
  meta.value.audio = "";
  delete meta.value.audioType;
  timeline.value.reveal(0);
}
function replaceAudio() {
  replacedDuration = total.value;
  clearAudio();
  modal.value = "";
}
function installAudio({ file, wave, duration }, position = 0) {
  resetSourceNotice();
  audio.pause();
  const url = URL.createObjectURL(file),
    old = audio.src;
  mediaFile = file;
  meta.value.audioType = file.type;

  audio.src = url;
  audio.load();
  if (old) URL.revokeObjectURL(old);
  peaks.value = wave;
  total.value = duration;
  now.value = Math.min(duration, position);
  if (now.value) audio.currentTime = now.value / 1000;
  if (
    !meta.value.title ||
    meta.value.title === name.value.replace(/\.[^.]+$/, "")
  )
    meta.value.title = file.name.replace(/(?:\.fixed)?\.[^.]+$/, "");
  name.value = file.name;
  meta.value.audio = "./" + file.name;
  cap();
  timeline.value.reveal(now.value);
}
function embed(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
async function files(list, { nativeOpen = false, dropped = false } = {}) {
  over.value = false;
  const batch = Array.from(list);
  if (!nativeOpen) input.value.value = "";
  if (!batch.length || audioBlock.value) return;
  if (
    busy.value ||
    (!nativeOpen && fileBusy.value) ||
    rendering.value !== null
  ) {
    message("当前任务尚未完成，请稍后再导入");
    return;
  }
  if (
    job &&
    batch.some(
      (file) =>
        !/[.](txt|srt|vtt|lrc|ass|ssa)$/i.test(file.name) ||
        file.type.startsWith("audio/"),
    )
  )
    return message("音频处理尚未完成，请稍后再导入");
  if (introActive.value) closeIntro();
  busy.value = true;
  let source = "";
  try {
    const docs = [];
    let sound, timelineFile;
    for (const file of batch) {
      source = file.name;
      if (!file.size) throw Error("文件为空");
      const ext = file.name.split(".").pop().toLowerCase();
      if (
        /^(wav|m4a|mp3|flac|ogg|aac|opus|aif|aiff|wma|webm)$/.test(ext) ||
        file.type.startsWith("audio/")
      ) {
        if (sound) throw Error("一次只能导入一个音频");
        checkSourceAudioSize(file.size);
        sound = file;
        continue;
      }
      if (
        !["txt", "srt", "vtt", "lrc", "ass", "ssa", "json", "nsubs"].includes(
          ext,
        )
      )
        throw Error("不支持此文件类型");
      if (ext !== "txt") {
        if (timelineFile) throw Error("一次只能导入一个时间轴或工程");
        timelineFile = file;
      }
      if (file.size > 257 * 1024 ** 2) throw Error("工程或字幕文件过大");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (ext === "nsubs") {
        const { project, audio, cache } = readArchive(bytes, checkAudioSize);
        docs.push({ file, project, audio, cache, ext: "json" });
        continue;
      }
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (!text.trim() || text.includes("\0"))
        throw Error("请使用非空 UTF-8 文本");
      docs.push({ file, text, ext });
    }

    let newProject = false;
    if (dropped && sound && !docs.length && mediaFile) {
      const action = await askDecision(sound.name);
      if (action === "cancel") return;
      newProject = action === "new";
      if (newProject) {
        finish();
        if (!(await allowReplacement())) return;
      }
    }

    let prepared, report;
    for (const doc of docs) {
      if (doc.ext === "txt") continue;
      source = doc.file.name;
      doc.result = parse(
        doc.project ?? doc.text,
        doc.ext,
        mode.value,
        limit.value * 1000,
        0,
      );
      const { audioBase64, editor, ...meta } = doc.result.meta;
      if (meta.nerolisubs === 1) {
        if (
          editor &&
          (typeof editor !== "object" ||
            typeof (editor.draft ?? "") !== "string" ||
            !Array.isArray(editor.joins ?? []) ||
            !Object.hasOwn(modes, editor.mode ?? "auto"))
        )
          throw Error("工程文稿格式无效");
        if ((doc.audio || audioBase64) && !sound) {
          if (!doc.audio)
            checkAudioSize(
              Math.floor((audioBase64.length * 3) / 4) -
                (audioBase64.endsWith("==")
                  ? 2
                  : audioBase64.endsWith("=")
                    ? 1
                    : 0),
            );
          const result = doc.result;
          const bytes =
            doc.audio ??
            (Uint8Array.fromBase64
              ? Uint8Array.fromBase64(audioBase64)
              : Uint8Array.from(atob(audioBase64), (c) => c.charCodeAt(0)));
          const restored = new File(
            [bytes],
            result.meta.audio?.split(/[\\/]/).pop() || "song.wav",
            { type: result.meta.audioType || "audio/wav" },
          );
          if (meta.quality?.encodedAAC) {
            blockEditor("正在检查工程音频");
            const { loadProjectAudio } = await import("./quality");
            prepared = await loadProjectAudio(
              restored,
              (percent) => {
                audioBlock.value = "正在生成波形 " + percent + "%";
              },
              doc.cache,
            );
            report = meta.quality;
          } else sound = restored;
        }
      }
    }
    // Reject oversized mixed batches before replacing any project state.
    if (sound && docs.length) {
      source = sound.name;
      blockEditor("正在检查音频格式");
      await probeAudio(sound);
    }
    if (disposed) return;
    for (const doc of docs) {
      if (!doc.result) continue;
      source = doc.file.name;
      const duration =
        prepared?.duration ??
        (doc.result.meta.nerolisubs === 1 ? 0 : total.value);
      if (duration) applyLimit(doc.result.cues, duration, limit.value);
    }

    const opening = docs.some((doc) => doc.ext === "json");
    if (opening) {
      finish();
      audioBlock.value = "";
      if (!(await allowReplacement())) return;
    }
    const previousDuration =
      sound && !timelineFile ? total.value || replacedDuration : 0;
    if (prepared) {
      installAudio(prepared);
      replacedDuration = 0;
      quality.value = report;
    }

    for (const { ext, text, result } of docs) {
      if (ext === "txt") {
        timelineFocus();
        save();
        draft.value = [draft.value, text.trim()].filter(Boolean).join("\n\n");
        tab.value = "稿";
        selectRow("稿", 0);
        editing.value = false;
        continue;
      }
      const { editor } = result.meta;
      if (ext === "json" && result.meta.nerolisubs === 1) {
        if (!prepared) clearAudio();
        replacedDuration = 0;
        draft.value = editor?.draft || "";
        joins.value = editor?.joins || [];
        mode.value = editor?.mode || "auto";
        limit.value = editor?.limit ?? 5;
        editing.value = !draft.value;
        past.value = [];
        future.value = [];
      } else save();
      if (ext === "json" && !nativeOpen) nativeDocument = false;
      delete result.meta.audioBase64;
      delete result.meta.editor;
      delete result.meta.quality;
      cues.value = result.cues;
      if (ext === "json")
        meta.value = {
          ...defaults,
          ...result.meta,
          fontVariant: result.meta.fontVariant || "sc",
        };
      if (sound && mediaFile) meta.value.audio = "./" + mediaFile.name;
      tab.value = "轴";
      timelineFocus();
      editingCue.value = null;
      if (cues.value.length) select(cues.value[0]);
      else {
        tab.value = "稿";
        selectRow("稿", 0);
      }
    }
    if (opening && docs.length === 1 && !sound) savedState.value = snapshot();
    if (sound)
      processAudio(sound, newProject ? 0 : previousDuration, newProject);
    return true;
  } catch (e) {
    message(source + "：" + (e.message || String(e)));
  } finally {
    if (!job) audioBlock.value = "";
    busy.value = false;
  }
}
let mediaFile = null;
const quality = ref(null),
  checkingFile = ref(""),
  qcProgress = ref(0);
const reportView = quality;
const qcLabel = computed(() =>
  checkingFile.value
    ? checkingFile.value +
      (qcProgress.value < 100 ? " " + qcProgress.value + "%" : "")
    : quality.value?.status,
);
observeProject([checkingFile, quality], ([stage, report]) => {
  if (!stage && !report) qcOpen.value = false;
});
const colors = ["#81d9a0", "#ffda71", "#ff8e87"];
let job;
const audioBlock = ref("");
function blockEditor(stage) {
  finish();
  audio.pause();
  fileMenu.value = addMenu.value = qcOpen.value = false;
  modal.value = "";
  audioBlock.value = stage;
}
function clearTask() {
  job = null;
  checkingFile.value = "";
  audioBlock.value = "";
}
const sourceChanged = ref(false);
let sourceTimer;
function resetSourceNotice() {
  clearTimeout(sourceTimer);
  sourceChanged.value = false;
}
onUnmounted(resetSourceNotice);
function dismiss() {
  if (busy.value || rendering.value !== null) return;
  modal.value = "";
}
function cancelImport() {
  if (!job || !window.confirm("中止当前导入？已完成的处理将丢失。")) return;
  job.controller.abort();
  if (job.preview) clearAudio();
  clearTask();
}
function alignCues(list, offset) {
  for (const cue of list) {
    cue.start = Math.max(0, cue.start - offset);
    cue.end = Math.max(cue.start + 1, cue.end - offset);
    if (cue.lrcUntil != null)
      cue.lrcUntil = Math.max(cue.start + 1, cue.lrcUntil - offset);
  }
}
function commitReady() {
  if (!job?.ready || !audio.paused || playing.value) return;
  // Keep the current project intact until the new audio is ready.
  if (job.newProject) {
    clearAudio();
    nativeDocument = false;
    meta.value = { ...defaults };
    cues.value = [];
    draft.value = "";
    joins.value = [];
    mode.value = "auto";
    limit.value = 5;
    past.value = [];
    future.value = [];
    editingCue.value = null;
    editing.value = true;
    tab.value = "稿";
    timelineFocus();
    selectRow("稿", -1);
  }
  const { ready, report, previousDuration, preview } = job;
  const offset =
    preview && report.fixed ? Math.round(report.trimStart * 1000) : 0;
  if (offset) {
    alignCues(cues.value, offset);
    for (const entry of [...past.value, ...future.value]) {
      const state = JSON.parse(entry.json);
      alignCues(state.cues, offset);
      entry.json = JSON.stringify(state);
    }
  }
  installAudio(ready, Math.max(0, now.value - offset));
  quality.value = report;
  replacedDuration = 0;
  clearTask();
  const changed =
    previousDuration && Math.abs(previousDuration - total.value) > 50;
  sourceChanged.value = true;
  sourceTimer = setTimeout(resetSourceNotice, 3000);
  if (changed)
    message(
      "时长从 " +
        stamp(previousDuration) +
        " 变为 " +
        stamp(total.value) +
        "，请核对字幕时间",
    );
}
async function probeAudio(file) {
  const { inspect } = await import("./quality");
  await inspect(file, new AbortController().signal, null, undefined, false, {
    probeOnly: true,
  });
}
async function processAudio(file, previousDuration, newProject) {
  const task = (job = {
    controller: new AbortController(),
    previousDuration,
    newProject,
  });
  const { signal } = task.controller;
  blockEditor("正在质检");
  checkingFile.value = "正在质检";
  qcProgress.value = 0;
  // Decode concurrently, but never publish a preview before QC succeeds.
  let encoding = false;
  function publishPreview() {
    if (!encoding || job !== task || task.ready || !task.prepared) return;
    task.preview = true;
    installAudio(task.prepared, now.value);
    task.prepared = null;
    audioBlock.value = "";
  }
  function onProbed() {
    // Large sources stay in FFmpeg until the smaller AAC is ready.
    if (mediaFile || job !== task || file.size > maxWorkingAudioBytes) return;
    prepareAudio(file, signal).then(
      (prepared) => {
        if (job !== task || task.ready) return;
        task.prepared = prepared;
        publishPreview();
      },
      (error) => {
        // Web Audio lacks some codecs. FFmpeg remains authoritative.
        if (!signal.aborted && job === task)
          console.info("无法试听原文件，等待 AAC", error.message);
      },
    );
  }
  function progress(value, label) {
    if (job !== task) return;
    qcProgress.value = Math.max(qcProgress.value, Math.floor(value));
    if (label) checkingFile.value = label;
  }
  try {
    const { inspect } = await import("./quality");
    signal.throwIfAborted();
    const report = await inspect(file, signal, null, progress, false, {
      onProbed,
    });
    signal.throwIfAborted();
    const repair = report.items.some((i) => i.level === 1);
    encoding = true;
    audioBlock.value = mediaFile && !newProject ? "" : "正在准备音频";
    publishPreview();
    qcProgress.value = 0;
    checkingFile.value = "转码 AAC";
    const encoded = await inspect(
      file,
      signal,
      repair ? report : null,
      progress,
      !repair,
    );
    signal.throwIfAborted();
    checkingFile.value = "生成波形";
    const ready = await prepareAudio(encoded, signal);
    signal.throwIfAborted();
    task.ready = ready;
    task.report = {
      ...(repair ? workingReport(report) : report),
      encodedAAC: true,
    };
    checkingFile.value = "等待暂停换源";
    qcProgress.value = 100;
    commitReady();
  } catch (error) {
    if (job !== task || signal.aborted) return;
    task.controller.abort();
    if (task.preview) clearAudio();
    clearTask();
    message(
      file.name +
        (encoding ? " 转码失败：" : " 质检失败：") +
        (error.message || String(error)).slice(-180),
    );
  }
}
onUnmounted(() => {
  job?.controller.abort();
  job = null;
});
const rendering = ref(null);
import { layouts } from "./stage";
const target = computed(() =>
  Object.hasOwn(layouts, meta.value.layout) ? meta.value.layout : "portrait",
);
const orientation = computed({
  get: () => (target.value === "portrait" ? "portrait" : "landscape"),
  set: (value) => (meta.value.layout = value),
});
const ledStretch = computed({
  get: () => target.value === "led",
  set: (on) => (meta.value.layout = on ? "led" : "landscape"),
});
import { readBackground } from "./background";
async function changeBackground(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    const data = await readBackground(file);
    save();
    meta.value.background = {
      mask: true,
      x: 50,
      y: 50,
      brightness: 100,
      ...meta.value.background,
      data,
    };
  } catch {
    message("无法读取背景图，请选择 JPEG、PNG 或 WebP");
  }
}
function saveFixed() {
  const link = document.createElement("a");
  link.href = audio.src;
  link.download = mediaFile.name;
  link.click();
}
const layout = computed(() => layouts[target.value]);
async function exportMovie() {
  const outputTarget = target.value;
  if (job || busy.value || !mediaFile || rendering.value !== null) return;
  rendering.value = -1;
  audio.pause();
  try {
    const file = mediaFile;
    const [items, settings] = JSON.parse(
      JSON.stringify([cues.value, { ...meta.value, quality: quality.value }]),
    );
    const { renderMovie } = await import("./movie.js");
    const blob = await renderMovie(
      file,
      items,
      settings,
      (n) => (rendering.value = n),
      outputTarget,
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (settings.title || "字幕") + ".mp4";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    modal.value = "";
  } catch (e) {
    message("MP4 导出失败：" + e.message);
  } finally {
    rendering.value = null;
  }
}
// Compare only persisted data. Keep no strong reference to old audio buffers.
const mediaIds = new WeakMap();
let nextMediaId = 0;
function snapshot() {
  if (mediaFile && !mediaIds.has(mediaFile))
    mediaIds.set(mediaFile, ++nextMediaId);
  const state = introBackup ?? currentState();
  const { draft, joins, mode, limit } = state.editor ?? state;
  return JSON.stringify([
    state.cues,
    state.meta,
    draft,
    joins,
    mode,
    limit,
    quality.value,
    mediaIds.get(mediaFile),
  ]);
}
const savedState = ref(snapshot());
const decision = shallowRef(null);
const unsaved = computed(
  () => !introActive.value && snapshot() !== savedState.value,
);
function askDecision(audioName = "") {
  return new Promise((resolve) => {
    decision.value = { resolve, audioName };
  });
}
function choose(value) {
  decision.value?.resolve(value);
  decision.value = null;
}
async function allowReplacement() {
  if (snapshot() === savedState.value && !job) return true;
  audio.pause();
  const choice = await askDecision();
  if (choice === "discard") return true;
  if (choice !== "save") return false;
  return (
    (await download("nsubs", desktop ? "save" : undefined, true)) &&
    savedState.value === snapshot()
  );
}
let exiting = false;
async function requestClose() {
  if (exiting || decision.value) return;
  if (fileBusy.value || busy.value || rendering.value !== null)
    return message("请等待当前任务完成");
  if (introActive.value) closeIntro();
  finish();
  fileBusy.value = true;
  try {
    if (!(await allowReplacement())) return;
    exiting = true;
    await window.__TAURI_INTERNALS__.invoke("confirm_exit");
  } catch (error) {
    exiting = false;
    message(String(error));
  } finally {
    fileBusy.value = false;
  }
}
let nativeDocument = false;
const fileBusy = ref(false);
async function acceptNativeProject(bytes, invoke) {
  if (!bytes?.byteLength) return false;
  const loaded = await files(
    [
      new File(
        [bytes],
        new Uint8Array(bytes)[0] === 80 ? "project.nsubs" : "project.json",
      ),
    ],
    { nativeOpen: true },
  );
  if (loaded) {
    await invoke("accept_project");
    nativeDocument = true;
  }
  return loaded;
}
const externalPending = ref(false);
function requestExternalProject() {
  externalPending.value = true;
}
async function receiveExternalProject() {
  externalPending.value = false;
  const invoke = window.__TAURI_INTERNALS__.invoke;
  fileBusy.value = true;
  try {
    await acceptNativeProject(await invoke("external_project"), invoke);
  } catch (e) {
    message(String(e));
  } finally {
    fileBusy.value = false;
  }
}
let stopOpenListener, stopCloseListener;
function listenNative(event, handler) {
  const internals = window.__TAURI_INTERNALS__;
  if (!internals?.transformCallback) return Promise.resolve(() => {});
  const callback = internals.transformCallback(handler);
  return internals
    .invoke("plugin:event|listen", {
      event,
      target: { kind: "Any" },
      handler: callback,
    })
    .then((eventId) => async () => {
      internals.unregisterCallback?.(callback);
      await internals
        .invoke("plugin:event|unlisten", { event, eventId })
        .catch(() => {});
    });
}
const fileBlocked = computed(
  () =>
    busy.value ||
    fileBusy.value ||
    !!checkingFile.value ||
    rendering.value !== null,
);
function saveShortcut(e) {
  if (
    e.code !== "KeyS" ||
    !(e.ctrlKey || e.metaKey) ||
    e.altKey ||
    (e.shiftKey && !desktop)
  )
    return;
  e.preventDefault();
  if (
    e.repeat ||
    e.isComposing ||
    decision.value ||
    audioBlock.value ||
    introActive.value ||
    modal.value ||
    fileBlocked.value
  )
    return;
  fileMenu.value = addMenu.value = qcOpen.value = false;
  fileAction(e.shiftKey ? "as" : "save");
}
async function fileAction(action) {
  if (job) return message("请等待音频处理完成");
  if (fileBusy.value || busy.value || rendering.value !== null) return;
  modal.value = "";
  const invoke = window.__TAURI_INTERNALS__?.invoke;
  fileBusy.value = true;
  try {
    if (action === "open")
      await acceptNativeProject(await invoke("open_project"), invoke);
    else await download("nsubs", desktop ? action : undefined);
  } catch (e) {
    message(String(e));
  } finally {
    fileBusy.value = false;
  }
}
async function download(format, action, replacing = false) {
  if (job || (busy.value && !replacing)) return message("请等待音频处理完成");
  const baseline = format === "nsubs" ? snapshot() : null;
  const archive = format === "nsubs",
    ext = archive ? "json" : format;
  try {
    const project =
      ext === "json"
        ? {
            ...meta.value,
            nerolisubs: 1,
            editor: {
              draft: draft.value,
              joins: joins.value,
              mode: mode.value,
              limit: limit.value,
            },
            quality: quality.value,
          }
        : meta.value;
    if (ext === "json" && mediaFile) {
      project.audio = "./" + mediaFile.name;
      project.audioType = mediaFile.type;
      if (!archive) project.audioBase64 = await embed(mediaFile);
    }
    const serialized = serialize(
      cues.value,
      ext,
      project,
      ext === "json" ? 0 : total.value,
    );
    const wave = peaks.value;
    const s = archive
      ? packProject(
          JSON.parse(serialized),
          mediaFile ? new Uint8Array(await mediaFile.arrayBuffer()) : null,
          wave,
        )
      : serialized;
    if (action) {
      const saved = await window.__TAURI_INTERNALS__.invoke("save_project", s, {
        headers: {
          "x-save-as": action === "as" || !nativeDocument ? "1" : "0",
        },
      });
      if (saved) {
        nativeDocument = true;
        savedState.value = baseline;
        message("工程已保存");
      }
      return saved;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([s], {
        type: archive ? "application/zip" : "text/plain;charset=utf-8",
      }),
    );
    a.download = (meta.value.title || "字幕") + "." + format;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    if (archive) savedState.value = baseline;
    modal.value = "";
    return true;
  } catch (e) {
    message(e.message || String(e));
  }
}
observeProject(
  [cues, draft, joins, mode, limit, meta, quality],
  session.changed,
  { deep: true, flush: "sync" },
);
function finish(at) {
  if (introActive.value) return;
  if (!pending.value) return;
  const start = pending.value.start;
  pending.value = null;
  create(
    start,
    typeof at === "number" ? at : Math.round(audio.currentTime * 1000),
    0,
    true,
  );
}
const modifier = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+";
function key(e) {
  if (e.defaultPrevented && e.code === "KeyS") return;
  if ((e.metaKey || e.ctrlKey) && e.code === "KeyA") {
    if (e.target?.matches?.("input,textarea") || e.target?.isContentEditable)
      return;
    e.preventDefault();
    if (
      e.repeat ||
      e.isComposing ||
      e.altKey ||
      decision.value ||
      audioBlock.value ||
      introActive.value ||
      modal.value ||
      fileMenu.value ||
      addMenu.value ||
      qcOpen.value ||
      busy.value ||
      fileBusy.value ||
      pending.value ||
      editingCue.value ||
      e.target?.closest?.(".v-overlay")
    )
      return;
    const owner = timelineTarget ? "轴" : tab.value;
    const count = owner === "稿" ? rows.value.length : cues.value.length;
    const exclude = new Set(
      e.shiftKey && view.value === owner ? chosen.value : [],
    );
    const ids = Array.from({ length: count }, (_, i) => i).filter(
      (i) => !exclude.has(i),
    );
    selectRow(owner, ids[0] ?? -1);
    if (count) {
      tab.value = owner;
      chosen.value = ids;
      followTime.value = true;
    }
    return;
  }
  if (decision.value) {
    if (e.code === "Escape") choose("cancel");
    if (e.metaKey || e.ctrlKey) e.preventDefault();
    return;
  }
  if (audioBlock.value) {
    if (e.code === "Escape" || e.metaKey || e.ctrlKey) e.preventDefault();
    return;
  }
  // Let the menu consume navigation keys without also moving the playhead.
  if (e.target?.closest?.(".qc-popup")) return;
  if (fileMenu.value || addMenu.value || e.target?.closest?.(".command-list")) {
    if (!desktop || !(e.metaKey || e.ctrlKey) || e.code !== "KeyO") return;
    fileMenu.value = addMenu.value = false;
  }
  if (
    desktop &&
    !introActive.value &&
    !modal.value &&
    (e.metaKey || e.ctrlKey) &&
    e.code === "KeyO"
  ) {
    e.preventDefault();
    if (!e.repeat) fileAction("open");
    return;
  }
  if (introActive.value) {
    if (e.code === "Escape") closeIntro();
    return;
  }
  if (e.code === "Escape" && modal.value) {
    e.preventDefault();
    dismiss();
    return;
  }
  if (busy.value) return;
  if (e.code === "Escape" && editingCue.value) {
    e.preventDefault();
    closeCueEditor();
    return;
  }
  if (
    !modal.value &&
    !e.isComposing &&
    (e.ctrlKey || e.metaKey) &&
    e.code === "KeyG"
  ) {
    e.preventDefault();
    if (!e.repeat) groupSelection(e.shiftKey);
    return;
  }
  if (e.code === "Escape" && e.target.matches("textarea,input")) {
    e.target.blur();
    return;
  }
  if (
    modal.value ||
    e.isComposing ||
    e.target.closest("input,textarea,select,[contenteditable=true]")
  )
    return;
  const k = e.code;
  if ((e.ctrlKey || e.metaKey) && k === "KeyZ") {
    e.preventDefault();
    return e.shiftKey
      ? undo(future.value, past.value)
      : undo(past.value, future.value);
  }
  if ((e.ctrlKey || e.metaKey) && ["Equal", "Minus", "Digit0"].includes(k)) {
    e.preventDefault();
    if (!e.repeat)
      k === "Digit0"
        ? timeline.value?.setZoom?.(75, now.value)
        : timeline.value?.zoomBy?.(k === "Equal" ? 1.25 : 0.8, now.value);
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (k === "Space") {
    timelineFocus();
    e.preventDefault();
    if (!e.repeat) toggle();
  }
  if (k === "ArrowLeft" || k === "ArrowRight") {
    timelineFocus();
    e.preventDefault();
    seek(now.value + (k === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1000 : 100));
  }
  if (k === "Delete" || k === "Backspace") {
    e.preventDefault();
    if (!e.repeat) remove();
    return;
  }
  if (!["KeyJ", "KeyK"].includes(k) || e.repeat) return;
  if (!total.value) return message("先导入音频");
  const boundary = audio.ended ? 0 : Math.round(audio.currentTime * 1000);
  if (pending.value) finish(boundary);
  if (!rows.value.length) return message("文稿已用完，请添加下一句");
  editing.value = false;
  tab.value = "稿";
  selectRow("稿", 0);
  if (audio.ended) seek(0);
  timelineFocus();
  pending.value = { key: k, start: boundary, text: rows.value[0] };
  if (audio.paused) toggle();
}
function release(e) {
  if (pending.value?.key === e.code) finish();
}
function leave(e) {
  if (exiting || (!job && snapshot() === savedState.value)) return;
  e.preventDefault();
  e.returnValue = true;
}
const events = {
  keydown: key,
  keyup: release,
  blur: finish,
  beforeunload: leave,
  online: retryFonts,
};
let disposed = false;
function trackPointer(event) {
  pointer.value = { x: event.clientX, y: event.clientY };
  moveResize(event);
}
onMounted(() => {
  Object.entries(events).forEach(([k, f]) => window.addEventListener(k, f));
  window.addEventListener("keydown", saveShortcut, true);
  window.addEventListener("pointermove", trackPointer);
  window.addEventListener("pointerup", stopResize);
  if (desktop) {
    observeProject(
      () =>
        externalPending.value &&
        !fileBusy.value &&
        !busy.value &&
        !checkingFile.value &&
        rendering.value === null &&
        !pending.value &&
        !fileMenu.value &&
        !addMenu.value &&
        !modal.value,
      (ready) => {
        if (ready && !disposed) receiveExternalProject();
      },
    );
    window.addEventListener("focus", requestExternalProject);
    listenNative("neroli-request-close", requestClose)
      .then((stop) => (disposed ? stop() : (stopCloseListener = stop)))
      .catch((error) => message(String(error)));
    listenNative("neroli-open-project", requestExternalProject)
      .then((stop) => (disposed ? stop() : (stopOpenListener = stop)))
      .catch((error) => console.warn("无法监听工程打开事件", error))
      .finally(requestExternalProject);
  }
});
onUnmounted(() => {
  disposed = true;
  stopOpenListener?.();
  stopCloseListener?.();
  audio.pause();
  URL.revokeObjectURL(audio.src);
  Object.entries(events).forEach(([k, f]) => window.removeEventListener(k, f));
  window.removeEventListener("keydown", saveShortcut, true);
  window.removeEventListener("pointermove", trackPointer);
  window.removeEventListener("pointerup", stopResize);
  window.removeEventListener("focus", requestExternalProject);
});
</script>
<template>
  <v-app
    :class="{ 'tour-mode': introActive }"
    :data-demo="demoPhase || undefined"
    @dragover.prevent="
      over = !audioBlock && $event.dataTransfer.types.includes('Files')
    "
    @dragleave="!$event.relatedTarget && (over = false)"
    @drop.prevent="files($event.dataTransfer.files, { dropped: true })"
  >
    <input
      hidden
      type="file"
      multiple
      ref="input"
      accept="audio/*,.wav,.m4a,.mp3,.flac,.ogg,.aac,.opus,.aif,.aiff,.wma,.webm,.lrc,.nsubs,.json,.txt,.srt,.vtt,.ssa,.ass"
      @change="files(input.files)"
    />
    <div
      class="font-status"
      role="status"
      v-if="progress.done < progress.total || progress.failed"
    >
      <template v-if="progress.done < progress.total"
        >加载字体 {{ progress.done }} / {{ progress.total }}
        <progress
          aria-label="加载字体"
          :value="progress.done"
          :max="progress.total"
      /></template>
      <template v-else>部分字体加载失败，暂用系统字体</template>
    </div>
    <header :inert="introActive || !!audioBlock">
      <div class="project-tools">
        <v-menu
          v-model="fileMenu"
          location="bottom start"
          :offset="6"
          :transition="false"
        >
          <template #activator="{ props }">
            <v-btn
              v-bind="props"
              class="app-menu"
              title="工程菜单"
              aria-label="工程菜单"
            >
              <img
                src="/nerolisubs.svg"
                width="28"
                height="28"
                alt=""
              /><ChevronDown />
            </v-btn>
          </template>
          <v-list class="command-list" density="compact" min-width="206">
            <v-list-item
              title="导入"
              :disabled="busy || fileBusy || rendering !== null"
              @click="input.click()"
            />
            <template v-if="desktop">
              <v-list-item
                v-for="entry in [
                  ['open', '打开工程', modifier + 'O'],
                  ['save', '保存', modifier + 'S'],
                  ['as', '另存为', modifier === '⌘' ? '⇧⌘S' : 'Ctrl+Shift+S'],
                ]"
                :key="entry[0]"
                :title="entry[1]"
                :disabled="fileBlocked"
                @click="fileAction(entry[0])"
              >
                <template #append>{{ entry[2] }}</template>
              </v-list-item>
            </template>
            <v-list-item
              class="menu-break"
              title="撤销"
              :disabled="busy || !past.length"
              @click="undo(past, future)"
              ><template #append>{{ modifier }}Z</template></v-list-item
            >
            <v-list-item
              title="重做"
              :disabled="busy || !future.length"
              @click="undo(future, past)"
              ><template #append>{{
                modifier === "⌘" ? "⇧⌘Z" : "Ctrl+Shift+Z"
              }}</template></v-list-item
            >
          </v-list>
        </v-menu>
        <v-btn
          v-if="!desktop"
          class="desktop-download"
          variant="tonal"
          color="primary"
          aria-label="下载桌面版"
          title="下载桌面版"
          @click="modal = '下载桌面版'"
          ><MonitorDown /><span>下载桌面版</span></v-btn
        >
        <v-btn icon title="帮助" aria-label="帮助" @click="modal = '帮助'"
          ><CircleHelp /><i v-if="update || agent.info" class="update-dot"
        /></v-btn>
        <v-btn
          icon
          title="语言与设置"
          aria-label="语言与设置"
          @click="modal = '项目设置'"
          ><Settings2
        /></v-btn>

        <span
          v-if="name || meta.title || unsaved"
          class="filename"
          :title="name || meta.title || '未命名工程'"
          >{{ name || meta.title || "未命名工程" }}</span
        >
        <i
          v-if="unsaved"
          class="unsaved-dot"
          role="img"
          aria-label="未保存"
          title="未保存"
        />
      </div>
      <div class="layout-bar">
        <select
          v-model="orientation"
          aria-label="画面版式"
          :title="
            (orientation === 'portrait' ? '焦廷标馆' : '演奏厅') +
            ' ' +
            layout.width +
            ' × ' +
            layout.height
          "
          :disabled="rendering !== null"
          @change="$event.target.blur()"
        >
          <option value="portrait">竖屏</option>
          <option value="landscape">横屏</option>
        </select>
        <v-switch
          v-if="orientation === 'landscape'"
          v-model="ledStretch"
          :disabled="rendering !== null"
          label="LED 拉伸"
          title="按 3200∶1520 排版，保持 1080 高度，仅横向压缩"
          hide-details
          density="compact"
        />
        <v-btn
          v-if="orientation === 'landscape'"
          :disabled="rendering !== null"
          @click="modal = '背景'"
          >背景</v-btn
        >
      </div>

      <div class="output-tools">
        <span v-if="sourceChanged" class="source-notice" role="status"
          ><Check aria-hidden="true" />已切换 AAC</span
        >
        <v-menu
          v-if="
            (checkingFile || quality) && !introActive && !busy && !audioBlock
          "
          v-model="qcOpen"
          open-on-hover
          :open-on-click="false"
          :open-delay="180"
          :close-delay="220"
          location="bottom end"
          :offset="6"
          :transition="false"
          :close-on-content-click="false"
        >
          <template #activator="{ props }">
            <v-btn
              v-bind="props"
              class="qc"
              icon
              rounded="circle"
              :aria-label="'音频处理 ' + qcLabel"
              :data-state="checkingFile ? 'processing' : 'report'"
              :color="checkingFile ? 'primary' : colors[quality.level]"
              @click.stop="qcOpen = true"
            >
              <v-progress-circular
                v-if="checkingFile"
                :size="30"
                :width="2"
                :model-value="qcProgress"
                :indeterminate="qcProgress === 0"
              >
                <Pause v-if="checkingFile === '等待暂停换源'" />
                <AudioLines v-else-if="checkingFile.includes('转码')" />
                <span v-else>{{ qcProgress }}%</span>
              </v-progress-circular>
              <Check v-else-if="quality.level === 0" />
              <TriangleAlert v-else-if="quality.level === 1" />
              <CircleAlert v-else />
            </v-btn>
          </template>
          <v-card class="qc-popup" @keydown.esc.stop="qcOpen = false">
            <div role="status">{{ qcLabel }}</div>
            <template v-if="checkingFile">
              <v-btn
                size="small"
                title="取消音频处理"
                @click="
                  qcOpen = false;
                  cancelImport();
                "
                >取消处理</v-btn
              >
            </template>
            <template v-else-if="quality">
              <div
                v-for="item in quality.items
                  .filter((item) => item.level)
                  .slice(0, 3)"
                :key="item.label"
                class="measurement"
              >
                <span>{{ item.label }}</span><span>{{
                  reportText(item.value)
                }}</span>
              </div>
              <v-btn
                size="small"
                @click="
                  qcOpen = false;
                  modal = '音频质检';
                "
                >查看完整报告</v-btn
              >
            </template>
          </v-card>
        </v-menu>
        <v-btn
          variant="tonal"
          aria-label="保存工程"
          :title="'保存工程 (' + modifier + 'S)'"
          aria-keyshortcuts="Control+S Meta+S"
          :disabled="fileBlocked"
          @click="fileAction('save')"
          ><Save /><span>保存工程</span></v-btn
        >
        <v-btn
          variant="flat"
          color="primary"
          aria-label="导出"
          :disabled="fileBlocked || (!cues.length && !draft && !name)"
          @click="modal = '导出'"
          ><Download /><span>导出</span></v-btn
        >
      </div>
    </header>
    <main
      :aria-busy="busy || fileBusy"
      :inert="introActive || !!audioBlock"
      :style="{ '--sidebar-width': leftWidth + 'px' }"
    >
      <section
        @pointerdown.capture="timelineTarget = false"
        @focusin="timelineTarget = false"
      >
        <nav>
          <button
            v-for="t in ['稿', '轴']"
            :class="{ chosen: t === tab }"
            @click="
              timelineTarget = false;
              tab = t;
              timelineFocus();
              if (view !== t) selectRow(t, t === '稿' ? 0 : -1);
            "
          >
            {{ t === "稿" ? "文稿" : "字幕" }}
            <small v-if="t === '稿' ? rows.length : cues.length">{{
              t === "稿" ? rows.length : cues.length
            }}</small>
          </button>
          <div class="space" />
          <v-btn
            v-if="
              listSelection.length && !(tab === '稿' && editing) && !pending
            "
            icon
            title="删除选中项"
            aria-label="删除选中项"
            @click="remove()"
            ><Trash2
          /></v-btn>
          <v-btn
            v-if="tab === '稿'"
            icon
            :title="editing ? '完成编辑' : '编辑文稿'"
            @click="editing = !editing"
            ><Check v-if="editing" /><Pencil v-else
          /></v-btn>
          <v-btn
            v-if="canGroup && !pending"
            size="small"
            @click="groupSelection(false)"
            >分组</v-btn
          >
          <v-btn
            v-else-if="
              listSelection.length === 1 &&
              !pending &&
              (tab === '轴'
                ? cues[chosen[0]]?.lines?.length > 1
                : !editing && groups[chosen[0]]?.parts.length > 1)
            "
            size="small"
            @click="groupSelection(true)"
            >解组</v-btn
          >
          <v-menu
            v-model="addMenu"
            :target="addTarget"
            location="bottom end"
            :offset="4"
            :transition="false"
          >
            <template #activator="{ props }">
              <v-btn
                v-if="tab === '轴'"
                v-bind="props"
                icon
                title="添加字幕"
                aria-label="添加字幕"
                @click.capture="addTarget = undefined"
                ><Plus
              /></v-btn>
            </template>
            <v-list class="command-list" density="compact" min-width="144">
              <v-list-item title="普通歌词" @click="insertPage('lyric')" />
              <v-list-item title="标题页" @click="insertPage('title')" />
              <v-list-item title="空白页" @click="insertPage('blank')" />
            </v-list>
          </v-menu>
        </nav>
        <textarea
          class="draft"
          v-if="tab === '稿' && (editing || !draft)"
          @paste="editing = true"
          @focusin="
            editing = true;
            draftSelection($event.target);
          "
          :value="draft"
          @input="editDraft"
          @select="draftSelection($event.target)"
          @click="draftSelection($event.target)"
          @keyup="draftSelection($event.target)"
          placeholder="粘贴文稿或拖入 TXT"
          aria-label="文稿"
          @focus="save"
          @keydown.esc="
            $event.target.blur();
            editing = false;
          "
          @blur="editing = false"
        ></textarea>
        <div class="items" v-else-if="tab === '稿'">
          <div
            class="item"
            :class="{ current: listSelection.includes(i) }"
            @click="pick(i, $event)"
            tabindex="0"
            @keydown.enter="pick(i, $event)"
            v-for="(s, i) in rows"
            draggable="true"
            @dragstart="$event.dataTransfer.setData('text/cue', i)"
            @dblclick="add(now, i)"
          >
            <GripVertical /><small>{{ pad(i + 1) }}</small
            ><span>{{ s }}</span>
          </div>
        </div>
        <div class="items" v-else>
          <div v-if="!cues.length" class="muted">
            导入字幕，或按住 Shift 在字幕轨拖出第一句
          </div>
          <button
            class="item"
            v-for="(c, i) in cues"
            :class="{
              current: listSelection.includes(i),
              live: active.includes(c),
            }"
            @click="pick(i, $event)"
          >
            <small>{{ stamp(c.start).slice(3) }}</small><span>{{
              body(c) ||
              (c.type === "title"
                ? "标题页"
                : c.type === "blank"
                  ? "空白页"
                  : "空字幕")
            }}</span>
          </button>
        </div>
      </section>
      <div
        class="pane-resizer"
        title="拖动调整文稿栏宽度"
        @pointerdown="startResize('columns', $event)"
      />
      <article>
        <div class="stage">
          <button
            class="empty"
            title="选择音频、字幕或文稿"
            :disabled="busy"
            v-if="!total && !cues.length && !preview.length"
            @click="input.click()"
          >
            <div class="wave">
              <i
                v-for="n in 35"
                :style="{
                  height:
                    Math.round(
                      5 +
                        42 *
                          Math.sin((n * Math.PI) / 36) ** 2 *
                          (0.3 + 0.7 * Math.abs(Math.sin(n * 0.55))),
                    ) + 'px',
                }"
              ></i>
            </div>
            <b>{{ busy ? "正在读取音频…" : "拖入或选择音频" }}</b>
          </button>
          <Stage
            v-else
            :key="target"
            :layout="layout"
            :items="preview"
            :font-batch="fontBatch"
            :meta="meta"
          />
        </div>
      </article>
    </main>
    <Intro v-if="introActive" @time="introTime" @close="closeIntro" />
    <footer
      v-else
      :inert="!!audioBlock"
      @pointerdown.capture="timelineFocus"
      @focusin="timelineFocus"
    >
      <code
        >{{ stamp(now) }} <em>/ {{ stamp(total) }}</em></code
      >
      <div class="timeline-tools" role="group" aria-label="时间轴工具">
        <v-btn
          v-for="(label, tool) in { range: '框选', draw: '画轴' }"
          :key="tool"
          icon
          :title="label"
          :aria-label="label"
          :aria-pressed="timelineTool === tool"
          :color="timelineTool === tool ? 'primary' : undefined"
          variant="flat"
          @click="timelineTool = tool"
        >
          <BoxSelect v-if="tool === 'range'" /><Pencil v-else />
        </v-btn>
      </div>
      <div class="transport">
        <v-btn icon title="上一句" @click="skip(-1)"><SkipBack /></v-btn>
        <v-btn
          icon
          title="播放 / 暂停"
          aria-keyshortcuts="Space"
          variant="flat"
          color="primary"
          @click="toggle"
          ><Pause v-if="playing" fill="currentColor" /><Play
            v-else
            fill="currentColor"
        /></v-btn>
        <v-btn icon title="下一句" @click="skip(1)"><SkipForward /></v-btn>
      </div>
      <div class="space" />
      <select
        v-model="rate"
        @change="
          audio.playbackRate = rate;
          $event.target.blur();
        "
        title="播放速度"
      >
        <option v-for="r in [0.5, 0.75, 1, 1.25, 1.5, 2]" :value="r">
          {{ r }}×
        </option>
      </select>
      <Minus /><input
        type="range"
        min="16"
        max="1600"
        v-model.number="zoom"
        title="时间轴缩放"
        @change="$event.target.blur()"
      /><Plus />
    </footer>
    <div
      v-if="!introActive"
      :inert="!!audioBlock"
      class="timeline-resizer"
      title="拖动调整时间轴高度"
      @pointerdown="startResize('timeline', $event)"
    />
    <Timeline
      :inert="introActive || !!audioBlock"
      :style="{ '--timeline-height': timelineHeight + 'px' }"
      @pointerdown.capture="
        timelineTarget = true;
        !($event.shiftKey && $event.target.closest('.clip')) && timelineFocus();
      "
      @focusin="
        timelineTarget = true;
        timelineFocus();
      "
      tabindex="0"
      ref="timeline"
      v-bind="{
        cues,
        duration,
        peaks,
        now,
        zoom,
        selected,
        editing: editingCue,
        pending,
        running: playing,
      }"
      @seek="seek"
      @create="create"
      @resize="resize"
      @move-selection="moveSelected"
      @pointerover="
        overDrawingArea = $event.target.matches('canvas, .lane, .rail')
      "
      @pointerout="overDrawingArea = false"
      :tool="timelineTool"
      :selection="view === '轴' ? chosen : []"
      @select-range="selectRange"
      @extend-selection="extendSelection"
      @toggle-selection="toggleSelection"
      @select="timelineSelect"
      @edit="openCueEditor"
      @zoom="zoom = $event"
      @drop-line="add"
      @insert-menu="openInsertMenu"
    >
      <template #editor>
        <div
          v-if="editingCue"
          class="cue-editor"
          @focusin="selectRow('轴', cues.indexOf(editingCue))"
        >
          <div class="times">
            <input
              v-for="k in ['start', 'end']"
              :key="k"
              :title="k === 'start' ? '开始' : '结束'"
              :value="stamp(editingCue[k])"
              @change="
                resize(
                  editingCue,
                  k === 'start' ? ms($event.target.value) : editingCue.start,
                  k === 'end' ? ms($event.target.value) : editingCue.end,
                );
                $event.target.value = stamp(editingCue[k]);
              "
              @keydown.enter="$event.target.blur()"
            />
            <div class="space" />
            <v-btn
              v-if="editingCue.type === 'lyric'"
              icon
              title="添加一组双语"
              @click="
                save();
                editingCue.lines.push({ en: '', zh: '' });
              "
              ><Plus /></v-btn
            ><v-btn icon title="删除字幕" @click="remove(editingCue)"
              ><Trash2 /></v-btn
            ><v-btn icon title="关闭编辑" @click="closeCueEditor"><X /></v-btn>
          </div>
          <div class="fields title-fields" v-if="editingCue.type === 'title'">
            <textarea
              rows="1"
              v-for="(label, k) in {
                titleEn: '外文标题',
                titleZh: '中文标题',
                show: '剧目',
                cast: '卡司',
              }"
              :key="k"
              :placeholder="label"
              v-model="editingCue[k]"
              @focus="save"
            />
          </div>
          <div
            class="fields"
            v-else
            v-for="(line, i) in editingCue.lines"
            :key="i"
          >
            <textarea
              rows="1"
              v-model="line.en"
              placeholder="外文"
              @focus="save"
            /><textarea
              rows="1"
              v-model="line.zh"
              placeholder="中文"
              @focus="save"
            /><button
              v-if="editingCue.lines.length > 1"
              class="line-remove"
              @click="
                save();
                editingCue.lines.splice(i, 1);
              "
            >
              <Minus />
            </button>
          </div>
        </div>
      </template>
    </Timeline>
    <v-dialog
      v-if="decision"
      model-value
      persistent
      no-click-animation
      :transition="false"
      :max-width="decision.audioName ? 460 : 400"
      :aria-labelledby="decision.audioName ? 'audio-choice' : 'unsaved-title'"
      @drop.prevent
      @dragover.prevent
    >
      <v-card v-if="decision.audioName" class="sheet">
        <h3 id="audio-choice">如何导入这段音频？</h3>
        <p style="overflow-wrap: anywhere">{{ decision.audioName }}</p>
        <p>替换音频会保留当前文稿和时间轴。新建工程会从空白时间轴开始。</p>
        <div
          style="
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            justify-content: flex-end;
          "
        >
          <v-btn variant="text" @click="choose('cancel')">取消</v-btn>
          <v-btn variant="tonal" @click="choose('new')">新建工程</v-btn>
          <v-btn color="primary" @click="choose('replace')">替换音频</v-btn>
        </div>
      </v-card>
      <v-card v-else class="sheet">
        <h3 id="unsaved-title">
          {{
            checkingFile
              ? "退出并放弃正在处理的音频和未保存的更改？"
              : "保存对当前工程的更改？"
          }}
        </h3>
        <div style="display: flex; gap: 8px; justify-content: flex-end">
          <v-btn variant="tonal" @click="choose('discard')">不保存</v-btn>
          <v-btn variant="tonal" @click="choose('cancel')">取消</v-btn>
          <v-btn v-if="!checkingFile" color="primary" @click="choose('save')">{{
            desktop ? "保存" : "下载工程并继续"
          }}</v-btn>
        </div>
      </v-card>
    </v-dialog>
    <v-dialog
      v-if="audioBlock"
      model-value
      persistent
      no-click-animation
      :transition="false"
      max-width="360"
      aria-labelledby="audio-stage"
      @dragover.prevent
      @drop.prevent
    >
      <v-card class="sheet">
        <div class="audio-stage" role="status">
          <v-progress-circular
            color="primary"
            :size="36"
            :width="3"
            :indeterminate="!checkingFile || !qcProgress || qcProgress >= 100"
            :model-value="qcProgress"
          />
          <div>
            <h3 id="audio-stage">{{ audioBlock }}</h3>
            <div v-if="checkingFile && checkingFile !== audioBlock">
              {{ qcLabel }}
            </div>
          </div>
        </div>
        <v-btn v-if="checkingFile" title="取消音频处理" @click="cancelImport()"
          >取消处理</v-btn
        >
      </v-card>
    </v-dialog>
    <v-dialog
      v-if="modal && !audioBlock"
      model-value
      :transition="false"
      no-click-animation
      :retain-focus="!introActive"
      :scrim="!introActive"
      persistent
      :class="{ 'tour-dialog': introActive }"
      @update:model-value="dismiss"
      :max-width="introActive ? 265 : 460"
    >
      <v-card class="sheet" :inert="introActive || !!audioBlock">
        <div class="times">
          <h3>{{ modal }}</h3>
          <div class="space" />
          <v-btn
            v-if="!busy && rendering === null"
            icon
            aria-label="关闭"
            @click="dismiss"
            ><X
          /></v-btn>
        </div>
        <template v-if="modal === '背景'">
          <input
            ref="photo"
            hidden
            type="file"
            accept="image/jpeg,image/png,image/webp"
            @change="changeBackground"
          />
          <v-btn @click="$refs.photo.click()">{{
            meta.background ? "更换图片" : "选择图片"
          }}</v-btn>
          <template v-if="meta.background?.data">
            <img
              class="bg-thumb"
              v-if="
                /^data:image\/(jpeg|png|webp);base64,/i.test(
                  meta.background.data,
                )
              "
              :src="meta.background.data"
              alt="背景原图"
            />
            <v-switch
              label="背景蒙版"
              hide-details
              :model-value="meta.background.mask !== false"
              @update:model-value="
                meta.background = { ...meta.background, mask: $event }
              "
            />
            <label
              v-for="(label, key) in {
                x: '水平位置',
                y: '垂直位置',
                brightness: '亮度',
              }"
              :key="key"
              class="bg-adjust"
              >{{ label }}
              <input
                type="range"
                min="0"
                max="100"
                :value="
                  meta.background[key] ?? (key === 'brightness' ? 100 : 50)
                "
                @input="
                  meta.background = {
                    ...meta.background,
                    [key]: Number($event.target.value),
                  }
                "
            /></label>
            <v-btn @click="delete meta.background">移除背景</v-btn>
          </template>
        </template>
        <template v-else-if="modal === '音频质检'">
          <template v-if="reportView">
            <strong
              v-if="reportView.level === 0 || reportView.failed"
              :style="{ color: colors[reportView.level] }"
              ><Check v-if="reportView.level === 0" />{{
                reportView.status
              }}</strong
            >
            <template v-for="level in [2, 1]" :key="level">
              <div v-if="reportView.items.some((i) => i.level === level)">
                <b :style="{ color: colors[level] }">{{
                  level === 2 ? "需人工处理" : "可自动修复"
                }}</b>
                <div
                  v-for="item in reportView.items.filter(
                    (i) => i.level === level,
                  )"
                  :key="item.label"
                >
                  <div class="measurement">
                    <span>{{ item.label }}</span><span>{{
                      reportText(item.value)
                    }}</span>
                  </div>
                </div>
              </div></template
            >
            <v-btn v-if="!busy && !checkingFile" @click="replaceAudio"
              >更换音源</v-btn
            >
            <v-btn v-if="reportView.fixed" @click="saveFixed"
              >保存修复副本</v-btn
            >
            <details v-if="!reportView.failed">
              <summary>
                {{ reportView.fixed ? "原音频检测详情" : "检测详情" }}
              </summary>
              <template v-if="reportView.original">
                <b>已自动处理（原始测量值，未复检）</b>
                <div
                  v-for="item in reportView.original.items.filter(
                    (i) => i.level === 1,
                  )"
                  :key="item.label"
                >
                  <div class="measurement">
                    <span>{{ item.label }}</span><span>{{
                      reportText(item.value)
                    }}</span>
                  </div>
                </div>
              </template>
              <div
                v-for="item in reportView.items.filter((i) => !i.level)"
                :key="item.label"
              >
                <div class="measurement">
                  <span>{{ item.label }}</span><span>{{
                    reportText(item.value)
                  }}</span>
                </div>
              </div>
              <div class="qc-standard">
                <div>{{ reportText(reportView.format) }}</div>
                <div>{{ reportView.standard || "NeroliSubs QC v1" }}</div>
                <div>{{ reportView.basis || "ITU-R BS.1770 / EBU R128" }}</div>
              </div>
            </details>
          </template>
        </template>
        <template v-else-if="modal === '帮助'">
          <v-btn variant="tonal" @click="openIntro()"><Play />新手教程</v-btn>
          <v-btn @click="modal = '快捷键'">快捷键</v-btn>
          <v-btn @click="modal = '关于'">关于 NeroliSubs</v-btn>
          <v-btn @click="openGitHub()">GitHub ↗</v-btn>
          <v-btn v-if="agent.web" @click="modal = '连接 WebMCP'">{{
            agent.info ? "WebMCP 已开启" : "连接 WebMCP"
          }}</v-btn>
          <template v-if="desktop">
            <v-btn @click="modal = '连接 GUI MCP'">连接 GUI MCP</v-btn>
            <v-btn :loading="checking" @click="check">检查更新</v-btn>
            <small v-if="status" role="status">{{ status }}</small>
            <v-btn
              v-if="update"
              color="primary"
              variant="tonal"
              @click="openGitHub(update.path)"
              >获取 {{ update.version }} ↗</v-btn
            >
          </template>
        </template>
        <DesktopDownloads v-else-if="!desktop && modal === '下载桌面版'" />
        <AgentPanel
          v-else-if="
            (desktop && modal === '连接 GUI MCP') ||
            (agent.web && modal === '连接 WebMCP')
          "
          :agent="agent"
        />
        <template v-else-if="modal === '关于'">
          <h3>
            NeroliSubs {{ current?.version || (desktop ? "桌面版" : "Web") }}
          </h3>
          <p>为音乐演出制作侧屏歌词视频。</p>
          <small class="credits"
            ><span>© 2026 leostudiooo</span><span>MITNC-1.0</span></small
          >
          <v-btn @click="openGitHub()">GitHub ↗</v-btn>
          <v-btn @click="modal = '帮助'">返回帮助</v-btn>
        </template>
        <template v-else-if="modal === '项目设置'">
          <v-text-field label="项目名" v-model="meta.title" />
          <v-select
            label="导入与文稿语言"
            v-model="mode"
            :items="languageItems"
            :menu-icon="ChevronDown"
          />
          <v-select
            label="原文字形"
            v-model="sourceFont"
            :items="sourceFontItems"
            :menu-icon="ChevronDown"
          />
          <v-select
            label="译文 / 单语字形"
            v-model="translationFont"
            :items="fontItems"
            :menu-icon="ChevronDown"
          />
          <details class="advanced">
            <summary>高级设置</summary>
            <div>
              <v-switch
                v-model="unifiedUi"
                label="使用 Noto Sans SC"
                title="Noto Sans SC"
                density="compact"
                hide-details
              />
              <div class="font-download">
                <v-btn
                  v-if="fontFiles.status === 'running'"
                  @click="offlineFonts.pause"
                  >暂停下载</v-btn
                >
                <v-btn v-else @click="downloadAllFonts">
                  <Download :size="16" />
                  {{
                    {
                      paused: "继续下载",
                      error: "重试下载",
                      complete: "重新检查",
                    }[fontFiles.status] || "下载全部字体"
                  }}
                </v-btn>
                <span v-if="fontFiles.status === 'complete'"
                  >全部字体已缓存</span
                >
                <template v-else-if="fontFiles.total">
                  <progress
                    aria-label="字体下载进度"
                    :max="fontFiles.total"
                    :value="fontFiles.done"
                  />
                  <span>{{ fontFiles.done }} / {{ fontFiles.total }}</span>
                </template>
              </div>
              <v-text-field
                label="LRC 单句上限（秒）"
                type="number"
                min=".1"
                max="60"
                step=".5"
                v-model.number="limit"
                @focus="save"
                @change="cap"
              />
              <v-text-field label="音频路径" v-model="meta.audio" />
              <v-text-field label="输出视频路径" v-model="meta.output" />
            </div>
          </details>
          <v-btn
            color="primary"
            variant="flat"
            @click="
              cap();
              modal = '';
            "
            >完成</v-btn
          >
        </template>
        <template v-else-if="modal === '快捷键'"
          ><p>
            从字幕轨空白处拖动框选，按住 ⌘ / Ctrl
            可从字幕块开始。字幕块和列表均可按 Shift 连选，按住
            {{ modifier }} 单击可加选或取消单项。{{ modifier }}A 全选，{{
              modifier
            }}Shift+A 反选。Ctrl / ⌘ + G 分组，加 Shift 解除分组。
          </p>
          <p>
            {{ modifier }}S　保存工程{{ desktop ? "" : "（下载 .nsubs 文件）" }}
          </p>
          <p>空格　播放或暂停</p>
          <p>J / K　按住开始，松开结束。按住一个键时按下另一个键，连续切句。</p>
          <p>← / →　移动 0.1 秒，按住 Shift 移动 1 秒</p>
          <p>Esc　退出文稿编辑</p>
          <p>
            标尺始终可定位。框选时拖动波形定位，按住 Shift
            临时画轴。画轴时拖动波形或空白轨道划定区间。Ctrl / ⌘ + 滚轮缩放。
          </p>
          <p>右键点击时间轴空白处，插入普通歌词、标题页或空白页。</p>
          <p>双击字幕块编辑，拖动移动整句，拖动两端微调时间。</p>
          <v-btn @click="modal = '帮助'">返回帮助</v-btn>
        </template>
        <template v-else-if="modal === '导出'">
          <div
            v-if="!total || rendering !== null"
            class="export-status"
            role="status"
          >
            {{
              rendering !== null
                ? rendering < 0
                  ? "正在准备字幕字体…"
                  : "正在生成 MP4 " + rendering + "%"
                : "导入音频后可导出 MP4"
            }}
          </div>
          <v-btn
            v-else
            class="video-export"
            :aria-label="
              'MP4 ' +
              (target === 'led' ? 'LED 拉伸 ' : '') +
              layout.width +
              ' × ' +
              layout.height
            "
            color="primary"
            variant="tonal"
            @click="exportMovie"
          >
            <span>MP4</span><span v-if="target === 'led'">LED 拉伸</span>
            <span>{{ layout.width }} × {{ layout.height }}</span>
          </v-btn>
          <v-btn
            variant="tonal"
            v-for="(label, k) in {
              json: '兼容 JSON',
              srt: 'SRT',
              vtt: 'WebVTT',
              lrc: 'LRC',
            }"
            :title="k === 'lrc' ? '仅保存开始时间' : undefined"
            @click="download(k)"
            >{{ label }}</v-btn
          ></template
        >
      </v-card></v-dialog
    >
    <Teleport to="body">
      <div
        v-if="nextCueText && !audioBlock"
        class="next-cue"
        aria-label="下一组"
        :style="nextCueStyle"
        aria-live="polite"
      >
        <span>{{ nextCueText }}</span>
      </div>
    </Teleport>
    <v-snackbar
      class="editor-notice"
      v-model="notice"
      location="bottom"
      :timeout="3200"
      >{{ toast }}</v-snackbar
    >
    <div class="drop" v-if="over">松开导入文件</div>
  </v-app>
</template>
