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
  Undo2,
  Redo2,
  Import,
  Download,
  Settings2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Plus,
  Minus,
  Trash2,
  Pencil,
  Check,
  CircleHelp,
  GripVertical,
  X,
} from "lucide-vue-next";
import AgentPanel from "./AgentPanel.vue";
import { useAgent } from "./agent.js";
import { packProject, unpackProject } from "./archive.js";
import Intro from "./Intro.vue";
import { useUiFont } from "./ui-font";
const unifiedUi = useUiFont();
import { useUpdates } from "./updates";
const { desktop, current, update, check, checking, status, openGitHub } =
  useUpdates();
import Timeline from "./Timeline.vue";
import { parse, serialize, manuscript, stamp, ms, body, pad } from "./formats";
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
  draft = ref(""),
  pending = ref(),
  zoom = ref(75),
  rate = ref(1);
const audio = new Audio(),
  peaks = shallowRef(),
  now = ref(0),
  total = ref(0),
  playing = ref(false),
  name = ref(""),
  busy = ref(false);
const input = ref(),
  timeline = ref(),
  modal = ref(""),
  toast = ref(""),
  over = ref(false),
  notice = ref(false);
const introKey = "nerolisubs.intro.v1";
const introActive = ref(false);
let introBackup;
const fullTour = ref(false);
function openIntro(full = false) {
  fullTour.value = full;
  finish();
  audio.pause();
  modal.value = "";
  if (!introActive.value) {
    introBackup = {
      cues: cues.value,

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

    zoom.value = Math.min(75, innerWidth / 14.5);
    now.value = 0;
    name.value = "";
    tab.value = "稿";
    view.value = "time";
    chosen.value = [];
    selected.value = null;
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
let lastPhase;
function introTime({ id, time, dialog, layout = "portrait" }) {
  if (!introActive.value) return;
  now.value = time;
  if (lastPhase === id) return;
  lastPhase = id;
  modal.value = dialog || "";
  meta.value.layout = layout;
  total.value = ["welcome", "import"].includes(id) ? 0 : 14000;
  name.value = total.value ? "末班车.wav" : "";
  peaks.value = total.value ? (music ??= musicPeaks()) : null;
  const writing = ["paste", "select", "group"].includes(id);
  const timing = ["j", "k", "gap", "drag"].includes(id);
  const left = Math.max(1, song.filter((c) => c.end <= time).length);
  draft.value = writing || timing ? song.slice(left).map(body).join("\n") : "";
  joins.value = ["group", "j"].includes(id) ? [1] : [];
  editing.value = id === "paste";
  tab.value = ["edit", "add"].includes(id) ? "轴" : "稿";
  view.value = ["select", "group"].includes(id)
    ? "稿"
    : id === "edit"
      ? "轴"
      : "time";
  chosen.value =
    id === "select" ? [0, 1] : id === "group" ? [0] : id === "edit" ? [3] : [];
  cues.value =
    !total.value || id === "prompt"
      ? []
      : song.slice(
          0,
          writing || timing
            ? left
            : id === "title" || id === "settings"
              ? 1
              : song.length,
        );
  selected.value =
    id === "title" ? cues.value[0] : id === "edit" ? cues.value[3] : null;
  pending.value =
    timing && id !== "gap"
      ? {
          start: song[left].start,
          key: id === "drag" ? "drag" : "Key" + id.toUpperCase(),
          text: body(song[left]),
        }
      : null;
}
function closeIntro() {
  lastPhase = undefined;
  modal.value = "";
  introActive.value = false;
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
  chosen.value = b.chosen;
  selected.value = b.selected;
  editing.value = b.editing;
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
  Number(sessionStorage.getItem("neroli-timeline-height")) || 240,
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
      150,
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
  view = ref("time");
const units = computed(() => manuscript(draft.value, mode.value));
const groups = computed(() => draftGroups(units.value, joins.value));
const rows = computed(() => groups.value.map((g) => g.parts.join("\n")));
const draftLines = (g) => pairGroup(g, mode.value);
const preview = computed(() => {
  if (pending.value && groups.value.length)
    return [{ type: "lyric", lines: draftLines(groups.value[0]) }];
  if (view.value === "time") return active.value;
  if (view.value === "稿")
    return chosen.value
      .map((i) => groups.value[i])
      .filter(Boolean)
      .map((g) => ({ type: "lyric", lines: draftLines(g) }));
  return chosen.value.map((i) => cues.value[i]).filter(Boolean);
});
const nextCueText = computed(() =>
  pending.value && rows.value[1] ? rows.value[1] : "",
);
function timelineFocus() {
  view.value = "time";
  chosen.value = [];
}
function pick(i, e = {}) {
  const same = view.value === tab.value;
  if (same && e.shiftKey && chosen.value.length) {
    const a = Math.min(i, anchor.value);
    chosen.value = Array.from(
      { length: Math.abs(i - anchor.value) + 1 },
      (_, k) => a + k,
    );
  } else {
    anchor.value = i;
    chosen.value =
      same && (e.ctrlKey || e.metaKey)
        ? chosen.value.includes(i)
          ? chosen.value.filter((n) => n !== i)
          : [...chosen.value, i].sort((a, b) => a - b)
        : [i];
  }
  view.value = tab.value;
  selected.value = tab.value === "轴" ? cues.value[chosen.value.at(-1)] : null;
}
function draftSelection(el) {
  if (document.activeElement !== el || el.value !== draft.value) return;
  const start = el.selectionStart,
    end = Math.max(start, el.selectionEnd - 1);
  let offset = 0,
    n = 0;
  const ids = [];
  for (const line of el.value.split("\n")) {
    if (line.trim()) {
      const unit = Math.floor(n++ / (mode.value.includes("-") ? 2 : 1));
      if (offset <= end && offset + line.length >= start) {
        const id = groups.value.findIndex(
          (g) => g.first <= unit && unit < g.first + g.parts.length,
        );
        if (id >= 0 && !ids.includes(id)) ids.push(id);
      }
    }
    offset += line.length + 1;
  }
  chosen.value = ids;
  anchor.value = ids[0] ?? 0;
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
    const last = groups.value[ids.at(-1)];
    if (
      !runEdit({
        op: split ? "splitDraft" : "joinDraft",
        first: ids[0],
        last: ids.at(-1),
      })
    )
      return;
    const el = document.querySelector(".draft");
    if (el) {
      draftSelection(el);
      return;
    }
    pick(ids[0]);
    if (split)
      pick(
        groups.value.findIndex(
          (g) => g.first === last.first + last.parts.length - 1,
        ),
        { shiftKey: true },
      );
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
import { progress } from "./fonts";
const fonts = {
  sc: "简体中文",
  tc: "繁體中文 · 台湾",
  hc: "繁體中文 · 香港",
  hk: "繁體中文 · 香港 (hk)",
};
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
import { liveProject } from "./domain/live.js";
import { watch as observeProject } from "vue";
const session = liveProject({
  id:
    globalThis.crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),
  read: currentState,
  busy: () =>
    !!(
      checkingFile.value ||
      rendering.value ||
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
    selected.value = null;
    timelineFocus();
  },
});
const agent = useAgent(session, currentState, () => ({
  duration: total.value,
  playhead: now.value,
  playing: playing.value,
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
}
function runEdit(action) {
  try {
    const result = execute(currentState(), [action], {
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
  meta.value = settings;
  mode.value = data.mode;
  limit.value = data.limit;
  selected.value = null;
  editing.value = !draft.value;
}
function insert(c) {
  if (!runEdit({ op: "insert", cue: c })) return;
  selected.value = c;
  nextTick(() =>
    document
      .querySelector(".item.current")
      ?.scrollIntoView({ block: "nearest" }),
  );
}
function create(start, end, index = 0) {
  if (end - start < 50) return message("字幕至少需要 50 毫秒");
  timelineFocus();
  if (groups.value[index]) {
    const previous = new Set(cues.value);
    if (!runEdit({ op: "timeDraft", start, end, index })) return;
    selected.value = cues.value.find((c) => !previous.has(c));
  } else {
    insert({ type: "lyric", start, end, lines: [{ zh: "", en: "" }] });
    tab.value = "轴";
    nextTick(() => document.querySelector(".inspector textarea")?.focus());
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
function insertPage(type, start = now.value) {
  modal.value = "";
  const end = pageEnd(start);
  if (end <= start) return message("请把播放头移到空白时段");
  audio.pause();
  timelineFocus();
  seek(start);
  tab.value = "轴";
  insert(
    type === "title"
      ? { type, start, end, titleEn: "", titleZh: "", show: "", cast: "" }
      : { type, start, end, lines: [] },
  );
  if (type === "title")
    nextTick(() =>
      document
        .querySelector('.inspector textarea[placeholder="中文标题"]')
        ?.focus(),
    );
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
  if (!runEdit({ op: "retime", index: cues.value.indexOf(c), start, end }))
    return;
  if (selected.value === c)
    selected.value = cues.value.find((c) => !old.has(c));
  if (view.value === "轴" && selected.value)
    pick(cues.value.indexOf(selected.value));
}
function remove() {
  if (selected.value) {
    timelineFocus();
    if (!runEdit({ op: "remove", index: cues.value.indexOf(selected.value) }))
      return;
    selected.value = null;
  }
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
  selected.value = c;
  seek(c.start);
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
async function loadAudio(file) {
  audio.pause();
  const ctx = new OfflineAudioContext(1, 1, 48000);
  const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
  const wave = waveform(
    Array.from({ length: decoded.numberOfChannels }, (_, i) =>
      decoded.getChannelData(i),
    ),
    decoded.sampleRate,
  );
  const url = URL.createObjectURL(file),
    old = audio.src;
  mediaFile = file;

  audio.src = url;
  audio.load();
  if (old) URL.revokeObjectURL(old);
  peaks.value = wave;
  total.value = Math.round(decoded.duration * 1000);
  now.value = 0;
  if (
    !meta.value.title ||
    meta.value.title === name.value.replace(/\.[^.]+$/, "")
  )
    meta.value.title = file.name.replace(/(?:\.fixed)?\.[^.]+$/, "");
  name.value = file.name;
  meta.value.audio = "./" + file.name;
  cap();
  timeline.value.reveal(0);
}
function embed(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
async function files(list, nativeOpen = false) {
  if (introActive.value && list.length) closeIntro();
  if (busy.value) return;
  let importedAudio = false;
  busy.value = true;
  over.value = false;
  try {
    const batch = Array.from(list);
    const audioFiles = batch.filter(
      (f) =>
        f.type.startsWith("audio/") ||
        /\.(wav|m4a|mp3|flac|ogg|aac|opus)$/i.test(f.name),
    );
    if (audioFiles.length) {
      const result = await preflight(audioFiles.at(-1));
      if (!result) return;
      await loadAudio(result.file);
      quality.value = result.report;
      importedAudio = true;
    }
    for (const file of batch.filter((f) => !audioFiles.includes(f))) {
      const archive = /\.nsubs$/i.test(file.name);
      const ext = archive ? "json" : file.name.split(".").pop().toLowerCase();
      if (!["txt", "srt", "vtt", "lrc", "ass", "ssa", "json"].includes(ext))
        throw Error("不支持此文件类型");
      const text = archive
        ? JSON.stringify(
            unpackProject(new Uint8Array(await file.arrayBuffer())),
          )
        : await file.text();
      if (ext === "txt") {
        timelineFocus();
        save();
        draft.value = [draft.value, text.trim()].filter(Boolean).join("\n");
        tab.value = "稿";
        editing.value = false;
        continue;
      }
      const result = parse(
        text,
        ext,
        mode.value,
        limit.value * 1000,
        total.value,
      );
      const { audioBase64, editor, quality: storedReport } = result.meta;
      if (ext === "json" && result.meta.nerolisubs === 1) {
        if (audioBase64 && !importedAudio) {
          const bytes = Uint8Array.fromBase64
            ? Uint8Array.fromBase64(audioBase64)
            : Uint8Array.from(atob(audioBase64), (c) => c.charCodeAt(0));
          const restored = new File(
            [bytes],
            result.meta.audio?.split(/[\\/]/).pop() || "song.wav",
            { type: result.meta.audioType || "audio/wav" },
          );
          await loadAudio(restored);
          quality.value = storedReport || null;
        } else if (!importedAudio && mediaFile) {
          audio.pause();
          URL.revokeObjectURL(audio.src);
          audio.removeAttribute("src");
          audio.load();
          mediaFile = null;
          peaks.value = null;
          quality.value = null;
          name.value = "";
          total.value = 0;
          now.value = 0;
        }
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
      if (importedAudio && mediaFile) meta.value.audio = "./" + mediaFile.name;
      tab.value = "轴";
      timelineFocus();
      if (cues.value.length) select(cues.value[0]);
      else {
        selected.value = null;
        tab.value = "稿";
      }
      if (ext === "lrc")
        message("已导入 LRC · 单句最长 " + limit.value + " 秒，可在设置中调整");
    }
    if (importedAudio && !cues.value.some((c) => c.type === "title")) {
      if (pageEnd(0) > 0) modal.value = "添加标题页？";
      else message("片头已占用。留出空白后，可在字幕栏点 + 添加标题页");
    }
    return true;
  } catch (e) {
    message(e.message || String(e));
  } finally {
    busy.value = false;
    input.value.value = "";
  }
}
let mediaFile;
const quality = ref(null),
  candidate = ref(null),
  checkingFile = ref("");
const reportView = computed(() => candidate.value || quality.value);
const colors = ["#81d9a0", "#ffda71", "#ff8e87"];
const qcProgress = ref(0),
  confirmRisk = ref(false);
let decide, job;
function dismiss() {
  if (job) job.abort();
  decide?.("cancel");
  modal.value = "";
}
function choose(action) {
  if (
    action !== "cancel" &&
    candidate.value?.level === 2 &&
    !confirmRisk.value
  ) {
    confirmRisk.value = action;
    return;
  }
  decide?.(action);
}
function updateCheck(value, label) {
  if (job?.signal.aborted) return;
  qcProgress.value = Math.max(qcProgress.value, Math.floor(value));
  if (label) checkingFile.value = label;
}
async function preflight(file) {
  const controller = (job = new AbortController());
  const { signal } = controller;
  modal.value = "音频质检";
  try {
    let plan;
    while (!signal.aborted) {
      qcProgress.value = 0;
      checkingFile.value = plan ? "修复音频" : "正在质检";
      let report;
      try {
        const { inspect } = await import("./quality");
        signal.throwIfAborted();
        const result = await inspect(file, signal, plan, updateCheck);
        signal.throwIfAborted();
        if (plan) {
          return { file: result, report: workingReport(plan) };
        }
        report = result;
      } catch (error) {
        if (signal.aborted) return;
        console.error(error);
        report = {
          status: plan ? "修复失败" : "质检未完成",
          failed: true,
          level: 2,
          items: [],
        };
      }
      candidate.value = report;
      checkingFile.value = "";
      if (report.level === 0) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        if (!signal.aborted) return { file, report };
        return;
      }
      const action = await new Promise((resolve) => (decide = resolve));
      decide = null;
      confirmRisk.value = false;
      if (action === "cancel") return;
      if (action === "continue") return { file, report };
      if (action === "fix") plan = report;
    }
  } finally {
    candidate.value = null;
    checkingFile.value = "";
    confirmRisk.value = false;
    job = null;
    modal.value = "";
  }
}
onUnmounted(() => {
  job?.abort();
  decide?.("cancel");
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
  if (!mediaFile || rendering.value !== null) return;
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
    message("MP4 导出失败 · " + e.message);
  } finally {
    rendering.value = null;
  }
}
let nativeDocument = false;
const fileBusy = ref(false);
async function fileAction(action) {
  if (fileBusy.value || busy.value || rendering.value !== null) return;
  modal.value = "";
  const invoke = window.__TAURI_INTERNALS__.invoke;
  fileBusy.value = true;
  try {
    if (action === "open") {
      const bytes = await invoke("open_project");
      if (
        bytes.byteLength &&
        (await files(
          [
            new File(
              [bytes],
              new Uint8Array(bytes)[0] === 80
                ? "project.nsubs"
                : "project.json",
            ),
          ],
          true,
        ))
      ) {
        await invoke("accept_project");
        nativeDocument = true;
      }
    } else await download("nsubs", action);
  } catch (e) {
    message(String(e));
  } finally {
    fileBusy.value = false;
  }
}
async function download(format, action) {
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
    const s = archive
      ? packProject(
          JSON.parse(serialized),
          mediaFile ? new Uint8Array(await mediaFile.arrayBuffer()) : null,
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
        message("工程已保存");
      }
      return;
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
    modal.value = "";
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
  );
}
function key(e) {
  if (
    desktop &&
    !introActive.value &&
    !modal.value &&
    (e.metaKey || e.ctrlKey) &&
    ["KeyO", "KeyS"].includes(e.code)
  ) {
    e.preventDefault();
    if (!e.repeat)
      fileAction(e.code === "KeyO" ? "open" : e.shiftKey ? "as" : "save");
    return;
  }
  if (introActive.value) {
    if (e.code === "Escape") closeIntro();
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
  if (k === "Delete" || k === "Backspace") remove();
  if (!["KeyJ", "KeyK"].includes(k) || e.repeat) return;
  if (!total.value) return message("先导入音频");
  const boundary = audio.ended ? 0 : Math.round(audio.currentTime * 1000);
  if (pending.value) finish(boundary);
  if (!rows.value.length) return message("文稿已用完，请添加下一句");
  editing.value = false;
  tab.value = "稿";
  if (audio.ended) seek(0);
  timelineFocus();
  pending.value = { key: k, start: boundary, text: rows.value[0] };
  if (audio.paused) toggle();
}
function release(e) {
  if (pending.value?.key === e.code) finish();
}
function leave(e) {
  if (
    introActive.value
      ? introBackup?.draft || introBackup?.cues.length
      : draft.value || cues.value.length
  )
    e.preventDefault();
}
const events = {
  keydown: key,
  keyup: release,
  blur: finish,
  beforeunload: leave,
};
onMounted(() => {
  Object.entries(events).forEach(([k, f]) => window.addEventListener(k, f));
  window.addEventListener("pointermove", moveResize);
  window.addEventListener("pointerup", stopResize);
});
onUnmounted(() => {
  audio.pause();
  URL.revokeObjectURL(audio.src);
  Object.entries(events).forEach(([k, f]) => window.removeEventListener(k, f));
  window.removeEventListener("pointermove", moveResize);
  window.removeEventListener("pointerup", stopResize);
});
</script>
<template>
  <v-app
    @dragover.prevent="over = $event.dataTransfer.types.includes('Files')"
    @dragleave="!$event.relatedTarget && (over = false)"
    @drop.prevent="files($event.dataTransfer.files)"
  >
    <input
      hidden
      type="file"
      multiple
      ref="input"
      accept="audio/*,.lrc,.nsubs,.json,.txt,.srt,.vtt,.ssa,.ass"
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
    <header :inert="introActive">
      <img src="../mark.svg" width="32" /><strong>NeroliSubs</strong>
      <v-btn v-if="desktop" :disabled="busy || fileBusy" @click="modal = '文件'"
        >文件</v-btn
      >
      <v-btn
        v-if="(quality || checkingFile) && !introActive"
        class="qc"
        size="small"
        variant="tonal"
        :disabled="!!checkingFile"
        :color="checkingFile ? undefined : colors[quality.level]"
        title="音频质检"
        @click="modal = '音频质检'"
        >{{ checkingFile || quality.status }}</v-btn
      >
      <span class="filename">{{ name || "未命名项目" }}</span>
      <div class="space" />
      <div class="layout-bar">
        <select
          v-model="orientation"
          aria-label="画面版式"
          :disabled="rendering !== null"
          @change="$event.target.blur()"
        >
          <option value="portrait">竖屏 · 焦廷标馆</option>
          <option value="landscape">横屏 · 演奏厅</option>
        </select>
        <v-switch
          v-if="orientation === 'landscape'"
          v-model="ledStretch"
          :disabled="rendering !== null"
          label="LED 拉伸"
          title="3200 × 1520 排版，拉伸至 1920 × 1080"
          hide-details
          density="compact"
        />
        <v-btn
          v-if="orientation === 'landscape'"
          :disabled="rendering !== null"
          @click="modal = '背景'"
          >背景</v-btn
        >
        <span>{{ layout.width }} × {{ layout.height }}</span>
      </div>

      <v-btn
        icon
        title="撤销"
        :disabled="!past.length"
        @click="undo(past, future)"
        ><Undo2
      /></v-btn>
      <v-btn
        icon
        title="重做"
        :disabled="!future.length"
        @click="undo(future, past)"
        ><Redo2
      /></v-btn>
      <v-btn icon title="帮助" aria-label="帮助" @click="modal = '帮助'"
        ><CircleHelp /><i v-if="update" class="update-dot"
      /></v-btn>
      <v-btn icon title="语言与设置" @click="modal = '项目设置'"
        ><Settings2
      /></v-btn>
      <v-btn variant="tonal" aria-label="导入" @click="input.click()"
        ><Import /><span>导入</span></v-btn
      >
      <v-btn
        variant="flat"
        color="primary"
        aria-label="导出"
        :disabled="!cues.length && !draft && !name"
        @click="modal = '导出'"
        ><Download /><span>导出</span></v-btn
      >
    </header>
    <main :inert="introActive" :style="{ '--sidebar-width': leftWidth + 'px' }">
      <section>
        <nav>
          <button
            v-for="t in ['稿', '轴']"
            :class="{ chosen: t === tab }"
            @click="
              tab = t;
              timelineFocus();
              selected = null;
            "
          >
            {{ t === "稿" ? "文稿" : "字幕" }}
            <small>{{ t === "稿" ? rows.length : cues.length }}</small>
          </button>
          <div class="space" />
          <v-btn
            v-if="tab === '稿'"
            icon
            :title="editing ? '完成编辑' : '编辑文稿'"
            @click="editing = !editing"
            ><Check v-if="editing" /><Pencil v-else
          /></v-btn>
          <v-btn v-else icon title="添加字幕" @click="modal = '新增'"
            ><Plus
          /></v-btn>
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
          placeholder="粘贴文稿，或拖入 TXT 文件&#10;每行一句，双语可在设置中配对"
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
            :class="{ current: view === '稿' ? chosen.includes(i) : i === 0 }"
            @click="pick(i, $event)"
            tabindex="0"
            @keydown.enter="pick(i, $event)"
            v-for="(s, i) in rows"
            draggable="true"
            @dragstart="$event.dataTransfer.setData('text/cue', i)"
            @dblclick="add(now, i)"
          >
            <GripVertical /><small>{{ pad(i + 1) }}</small
            ><span>{{ s }}</span
            ><small v-if="groups[i].parts.length > 1"
              >组 · {{ groups[i].parts.length }}</small
            >
          </div>
        </div>
        <div class="items" v-else>
          <div v-if="!cues.length" class="muted">
            导入字幕，或在波形上拖出第一句
          </div>
          <button
            class="item"
            v-for="(c, i) in cues"
            :class="{
              current: view === '轴' ? chosen.includes(i) : c === selected,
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
            }}</span
            ><small v-if="c.lines?.length > 1">组 · {{ c.lines.length }}</small>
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
            v-if="!total && !cues.length && !preview.length"
            @click="input.click()"
          >
            <div class="wave">
              <i
                v-for="n in 53"
                :style="{
                  height:
                    Math.round(
                      5 +
                        65 *
                          Math.sin((n * Math.PI) / 54) ** 2 *
                          (0.3 + 0.7 * Math.abs(Math.sin(n * 0.55))),
                    ) + 'px',
                }"
              ></i>
            </div>
            <b>{{ busy ? "正在读取音频…" : "拖入音频，开始打轴" }}</b>
            <span>或点击选择音频、字幕与文稿</span>
          </button>
          <Stage
            v-else
            :key="target"
            :layout="layout"
            :items="preview"
            :meta="meta"
          />
          <div v-if="nextCueText" class="next-cue" aria-live="polite">
            <small>下一组</small>
            <span>{{ nextCueText }}</span>
          </div>
        </div>
        <div
          class="inspector"
          v-if="selected"
          @focusin="
            view = '轴';
            chosen = [cues.indexOf(selected)];
            anchor = chosen[0];
          "
        >
          <div class="times">
            <input
              v-for="k in ['start', 'end']"
              :title="k === 'start' ? '开始' : '结束'"
              :value="stamp(selected[k])"
              @change="
                resize(
                  selected,
                  k === 'start' ? ms($event.target.value) : selected.start,
                  k === 'end' ? ms($event.target.value) : selected.end,
                );
                $event.target.value = stamp(selected[k]);
              "
              @keydown.enter="$event.target.blur()"
            />
            <div class="space" />
            <v-btn
              v-if="selected.type === 'lyric'"
              icon
              title="添加一组双语"
              @click="
                save();
                selected.lines.push({ en: '', zh: '' });
              "
              ><Plus /></v-btn
            ><v-btn icon title="删除字幕" @click="remove"><Trash2 /></v-btn
            ><v-btn
              icon
              title="关闭编辑"
              @click="
                selected = null;
                timelineFocus();
              "
              ><X
            /></v-btn>
          </div>
          <div class="fields" v-if="selected.type === 'title'">
            <textarea
              rows="1"
              v-for="(label, k) in {
                titleEn: '外文标题',
                titleZh: '中文标题',
                show: '剧目',
                cast: '卡司',
              }"
              :placeholder="label"
              v-model="selected[k]"
              @focus="save"
            />
          </div>
          <div class="fields" v-else v-for="(line, i) in selected.lines">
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
              v-if="selected.lines.length > 1"
              @click="
                save();
                selected.lines.splice(i, 1);
              "
            >
              <Minus />
            </button>
          </div>
        </div>
      </article>
    </main>
    <footer
      :inert="introActive"
      @pointerdown.capture="timelineFocus"
      @focusin="timelineFocus"
    >
      <code
        >{{ stamp(now) }} <em>/ {{ stamp(total) }}</em></code
      >
      <div class="transport">
        <v-btn icon title="上一句" @click="skip(-1)"><SkipBack /></v-btn>
        <v-btn
          icon
          title="播放 / 暂停"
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
      class="timeline-resizer"
      title="拖动调整时间轴高度"
      @pointerdown="startResize('timeline', $event)"
    />
    <Timeline
      :inert="introActive"
      :style="{ '--timeline-height': timelineHeight + 'px' }"
      @pointerdown.capture="timelineFocus"
      @focusin="timelineFocus"
      tabindex="0"
      ref="timeline"
      v-bind="{
        cues,
        duration,
        peaks,
        now,
        zoom,
        selected,
        pending,
        running: playing,
      }"
      @seek="seek"
      @create="create"
      @resize="resize"
      @select="selected = $event"
      @drop-line="add"
    />
    <Intro
      :full="fullTour"
      v-if="introActive"
      @time="introTime"
      @close="closeIntro"
    />
    <div class="hints">
      <kbd>Space</kbd> 播放 / 暂停 <kbd>J</kbd><kbd>K</kbd> 按住打轴，松开结束
      <span>拖动波形划定区间</span>
      <div class="space" />
      {{ modes[mode] }} · {{ fonts[meta.fontVariant] }}
    </div>
    <v-dialog
      :model-value="!!modal"
      :retain-focus="!introActive"
      :persistent="introActive"
      :class="{ 'tour-dialog': introActive }"
      @update:model-value="dismiss"
      :max-width="460"
    >
      <v-card rounded="xl" class="sheet" :inert="introActive">
        <div class="times">
          <h3>{{ modal }}</h3>
          <div class="space" />
          <v-btn icon @click="dismiss"><X /></v-btn>
        </div>
        <template v-if="modal === '文件'">
          <v-btn @click="fileAction('open')">打开工程　⌘ / Ctrl O</v-btn>
          <v-btn @click="fileAction('save')">保存　⌘ / Ctrl S</v-btn>
          <v-btn @click="fileAction('as')">另存为　⌘ / Ctrl Shift S</v-btn>
        </template>
        <template v-else-if="modal === '添加标题页？'">
          <p>
            从片头开始，显示 {{ pageEnd(0) / 1000 }} 秒。稍后可在时间轴调整。
          </p>
          <div class="times">
            <div class="space" />
            <v-btn @click="modal = ''">跳过</v-btn>
            <v-btn
              variant="flat"
              color="primary"
              @click="insertPage('title', 0)"
              >添加标题页</v-btn
            >
          </div>
        </template>
        <template v-else-if="modal === '背景'">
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
        <template v-else-if="modal === '新增'">
          <v-btn
            @click="
              modal = '';
              add();
            "
            >普通字幕</v-btn
          >
          <v-btn @click="insertPage('title')">标题页</v-btn>
          <v-btn @click="insertPage('blank')">空白页</v-btn>
        </template>
        <template v-else-if="modal === '音频质检'">
          <div v-if="checkingFile" role="status">
            {{ checkingFile }} · {{ qcProgress }}%<progress
              style="width: 100%; accent-color: #ffb58d"
              :value="qcProgress"
              max="100"
            />
          </div>
          <template v-else-if="reportView">
            <strong
              v-if="
                reportView.level === 0 || reportView.failed || reportView.fixed
              "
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
                  {{ item.label }}　{{ item.value }}
                </div>
              </div></template
            >
            <v-btn v-if="reportView.fixed" @click="saveFixed"
              >保存修复副本</v-btn
            >
            <details v-if="!reportView.failed">
              <summary>
                {{ reportView.fixed ? "原音频检测详情" : "检测详情" }}
              </summary>
              <div
                v-for="item in reportView.items.filter((i) => !i.level)"
                :key="item.label"
              >
                {{ item.label }}　{{ item.value }}
              </div>
              <small>{{ reportView.format }}</small>
            </details>
            <template v-if="candidate?.level">
              <template v-if="confirmRisk">
                <p>仍有未解决的问题。确定继续使用这份素材吗？</p>
                <div class="times">
                  <v-btn @click="confirmRisk = false">返回</v-btn
                  ><v-btn
                    variant="flat"
                    color="primary"
                    @click="choose(confirmRisk)"
                    >确认继续</v-btn
                  >
                </div>
              </template>
              <template v-else>
                <v-btn v-if="candidate.failed" @click="choose('retry')"
                  >重试</v-btn
                >
                <template v-if="candidate.items.some((i) => i.level === 1)">
                  <small>使用修复副本打轴，保留原文件。</small>
                  <v-btn variant="flat" color="primary" @click="choose('fix')"
                    >自动修复并继续</v-btn
                  >
                </template>
                <div class="times">
                  <v-btn @click="dismiss">取消导入</v-btn>
                  <div class="space" />
                  <v-btn variant="tonal" @click="choose('continue')"
                    >继续导入</v-btn
                  >
                </div>
              </template></template
            ></template
          ></template
        >
        <template v-else-if="modal === '帮助'">
          <v-btn variant="tonal" @click="openIntro()">新手教程</v-btn
          ><v-btn @click="openIntro(true)">完整演示</v-btn>
          <v-btn @click="modal = '快捷键'">快捷键</v-btn>
          <v-btn @click="modal = '关于'">关于 NeroliSubs</v-btn>
          <v-btn @click="openGitHub()">GitHub ↗</v-btn>
          <template v-if="desktop">
            <v-btn @click="modal = '连接 MCP / CLI'">连接 MCP / CLI</v-btn>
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
        <AgentPanel
          v-else-if="desktop && modal === '连接 MCP / CLI'"
          :agent="agent"
        />
        <template v-else-if="modal === '关于'">
          <h3>
            NeroliSubs {{ current?.version || (desktop ? "桌面版" : "Web") }}
          </h3>
          <p>为音乐演出制作侧屏歌词视频。</p>
          <small>© 2026 leostudiooo · MITNC-1.0</small>
          <v-btn @click="openGitHub()">GitHub ↗</v-btn>
          <v-btn @click="modal = '帮助'">返回帮助</v-btn>
        </template>
        <template v-else-if="modal === '项目设置'">
          <v-switch
            v-model="unifiedUi"
            label="更好的界面字体"
            title="Noto Sans SC"
            density="compact"
            hide-details
          />
          <label
            >导入与文稿语言<select v-model="mode">
              <option v-for="(label, k) in modes" :value="k">
                {{ label }}
              </option>
            </select></label
          >
          <label
            >原文字形<select v-model="meta.sourceVariant">
              <option value="auto">自动识别</option>
              <option value="jp">日语</option>
              <option value="kr">韩语</option>
              <option v-for="(label, k) in fonts" :key="k" :value="k">
                {{ label }}
              </option>
            </select></label
          >
          <label
            >译文 / 单语字形<select v-model="meta.fontVariant">
              <option v-for="(label, k) in fonts" :value="k">
                {{ label }}
              </option>
            </select></label
          >
          <v-text-field
            label="LRC 单句最长秒数"
            type="number"
            min=".1"
            max="60"
            step=".5"
            v-model.number="limit"
            @focus="save"
            @change="cap"
          />
          <v-text-field label="项目名" v-model="meta.title" />
          <v-text-field label="音频路径" v-model="meta.audio" />
          <v-text-field label="输出视频路径" v-model="meta.output" />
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
          ><p>Shift 点选连续多行，Ctrl / ⌘ + G 分组，加 Shift 解除分组。</p>
          <p>空格　播放或暂停</p>
          <p>J / K　按住开始，松开结束。按住一个键时按下另一个键，连续切句。</p>
          <p>← / →　移动 0.1 秒，按住 Shift 移动 1 秒</p>
          <p>Esc　退出文稿编辑</p>
          <p>拖动字幕块移动整句，拖动两端微调时间。</p>
          <v-btn @click="modal = '帮助'">返回帮助</v-btn>
        </template>
        <template v-else>
          <v-btn v-if="!total || rendering !== null" disabled>{{
            rendering !== null
              ? rendering < 0
                ? "正在准备字幕字体…"
                : "正在生成 MP4 · " + rendering + "%"
              : "MP4 · 请先导入音频"
          }}</v-btn>
          <v-btn v-else color="primary" variant="tonal" @click="exportMovie"
            >MP4
            {{
              target === "portrait"
                ? "竖屏"
                : target === "led"
                  ? "横屏 · LED 拉伸"
                  : "横屏"
            }}
            · {{ layout.width }} × {{ layout.height }}</v-btn
          >
          <v-btn
            variant="tonal"
            v-for="(label, k) in {
              nsubs: 'NeroliSubs 工程',
              json: '兼容 JSON',
              srt: 'SubRip · SRT',
              vtt: 'WebVTT',
              lrc: 'LRC · 仅开始时间',
            }"
            @click="download(k)"
            >{{ label }}</v-btn
          ></template
        >
      </v-card></v-dialog
    >
    <v-snackbar v-model="notice">{{ toast }}</v-snackbar>
    <div class="drop" v-if="over">松开导入文件</div>
  </v-app>
</template>
