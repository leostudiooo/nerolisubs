import { cachedWaveform } from "./archive.js";
import { projectWaveform } from "./waveform.js";
import { checkSourceAudioSize, checkAudioSpan } from "./domain/audioLimits.js";
import { FFmpeg } from "@ffmpeg/ffmpeg";
import { loadEngine } from "./ffmpeg-engine.js";
import core from "@ffmpeg/core?url";
import { QC_STANDARD, QC_BASIS } from "./domain/quality.js";
const HEAD_SILENCE_LIMIT = 0.5;
const TAIL_SILENCE_LIMIT = 2;
export async function loadProjectAudio(file, onProgress, cache) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    const data = await inspect(
      file,
      controller.signal,
      null,
      undefined,
      false,
      {
        projectWave: onProgress,
        cache,
      },
    );
    return { file, ...data };
  } catch (error) {
    if (controller.signal.aborted) throw Error("工程音频加载超时");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function inspect(
  file,
  signal,
  repair,
  progress = () => {},
  encodeOnly = false,
  { probeOnly = false, onProbed, projectWave, cache } = {},
) {
  checkSourceAudioSize(file.size);
  const ff = new FFmpeg();
  let wasmURL;
  let auxiliary;
  const stop = () => {
    auxiliary?.terminate();
    ff.terminate();
  };
  signal.addEventListener("abort", stop);
  try {
    progress(2, repair || encodeOnly ? "加载转码引擎" : "加载质检引擎");
    const binary = await loadEngine(signal);
    signal.throwIfAborted();
    wasmURL = URL.createObjectURL(binary);
    const config = { coreURL: new URL(core, location.href).href, wasmURL };
    await ff.load(config);
    progress(10, "读取音频");
    await ff.writeFile("audio", new Uint8Array(await file.arrayBuffer()));
    let start = 12,
      span = 0;
    ff.on("progress", ({ progress: f }) => {
      if (span && f >= 0 && f <= 1) progress(start + span * f);
    });
    if (repair || encodeOnly) {
      span = 85;
      progress(start, repair ? "修复音频并转码 AAC" : "转码 AAC");
      const logs = [];
      ff.on("log", ({ message }) => {
        logs.push(message);
        if (logs.length > 6) logs.shift();
      });
      let filter;
      if (repair) {
        const trimStart = Math.max(0, Number(repair.trimStart) || 0);
        const trimEnd = Math.max(0, Number(repair.trimEnd) || 0);
        const sourceEnd = Math.max(trimStart + 0.1, repair.duration - trimEnd);
        const outDuration = Math.max(0.05, sourceEnd - trimStart);
        const fade = Math.max(0, outDuration - 0.05);
        filter = [
          ...(trimStart > 0 || trimEnd > 0
            ? [
                "atrim=start=" +
                  trimStart.toFixed(3) +
                  ":end=" +
                  sourceEnd.toFixed(3),
                "asetpts=PTS-STARTPTS",
              ]
            : []),
          "highpass=f=20",
          "volume=" + repair.gain.toFixed(2) + "dB",
          "alimiter=limit=0.8913:attack=1:release=50:level=0:latency=1",
          "afade=t=in:d=0.05",
          "afade=t=out:st=" + fade.toFixed(3) + ":d=0.05",
          "aresample=48000",
        ].join(",");
      }
      if (
        await ff.exec([
          "-xerror",
          "-i",
          "audio",
          "-map",
          "0:a:0",
          ...(filter ? ["-af", filter] : []),
          "-ac",
          "2",
          "-ar",
          "48000",
          "-c:a",
          "aac",
          "-profile:a",
          "aac_low",
          "-b:a",
          "256k",
          "-map_metadata",
          "-1",
          "working.m4a",
        ])
      )
        throw Error(logs.join(" ") || "AAC 编码失败");
      return new File(
        [await ff.readFile("working.m4a")],
        file.name.replace(/\.[^.]+$/, "") + (repair ? ".fixed.m4a" : ".m4a"),
        {
          type: "audio/mp4",
        },
      );
    }
    let lines = [];
    ff.on("log", ({ message }) => lines.push(message));
    if (
      await ff.ffprobe([
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        "audio",
        "-o",
        "info.json",
      ])
    )
      throw Error(lines.join("\n"));
    const info = JSON.parse(await ff.readFile("info.json", "utf8"));
    const a = info.streams?.[0];
    if (!a) throw Error("文件中没有音频流");
    let duration = Number(a.duration || info.format.duration);
    checkAudioSpan(
      duration,
      Number(a.channels),
      Number(a.sample_rate),
      a.codec_name,
    );
    signal.throwIfAborted();
    if (projectWave) {
      if (a.codec_name !== "aac") throw Error("工程音频不是 AAC");
      const wave = cachedWaveform(cache, duration);
      if (wave) return { wave, duration: Math.round(duration * 1000) };
      return await projectWaveform(ff, duration, signal, projectWave);
    }
    if (probeOnly) return;
    onProbed?.();
    // Keep both full-track measurements continuous so R128 gating and peaks
    // are identical to the serial scan. Each worker owns a copy of the input.
    const parallel =
      navigator.hardwareConcurrency >= 2 &&
      (navigator.deviceMemory ?? 8) >= 4 &&
      file.size <= 64 * 1024 ** 2 &&
      duration >= 30;
    const loudness = "loudnorm=I=-18:TP=-1:LRA=11:print_format=json";
    const stats =
      "silencedetect=noise=-70dB:d=0.15,astats=metadata=0,aformat=sample_rates=" +
      Number(a.sample_rate);
    async function measure(filter, engine = ff) {
      const output = [];
      const collect = ({ message }) => output.push(message);
      engine.on("log", collect);
      try {
        signal.throwIfAborted();
        if (
          await engine.exec([
            "-hide_banner",
            "-nostats",
            "-xerror",
            "-i",
            "audio",
            "-map",
            "0:a:0",
            "-af",
            filter,
            "-f",
            "null",
            "-",
          ])
        )
          throw Error(output.slice(-8).join("\n"));
        return output.join("\n");
      } finally {
        engine.off("log", collect);
      }
    }
    async function details() {
      if (parallel) {
        auxiliary = new FFmpeg();
        await auxiliary.load(config);
        signal.throwIfAborted();
        await auxiliary.writeFile(
          "audio",
          new Uint8Array(await file.arrayBuffer()),
        );
      }
      const engine = auxiliary || ff;
      const log = await measure(
        parallel ? stats : stats + "," + loudness,
        engine,
      );
      // MP3 headers may estimate duration from bitrate. Use decoded frames
      // at the source rate for tail analysis, trimming and the final fade.
      const samples = Number(log.match(/Number of samples:\s*(\d+)/)?.[1]);
      if (samples > 0) {
        duration = samples / Number(a.sample_rate);
        checkAudioSpan(
          duration,
          Number(a.channels),
          Number(a.sample_rate),
          a.codec_name,
        );
      }
      if (!parallel) {
        start = 80;
        span = 15;
        progress(start, "检查声道与首尾");
      }
      const head = await measure("atrim=end=0.02,astats", engine);
      const mono =
        a.channels === 2
          ? await measure("pan=mono|c0=0.5*c0+0.5*c1,astats", engine)
          : "";
      const tail =
        duration >= 1
          ? [
              await measure(
                "atrim=start=" + (duration - 0.2) + ",astats",
                engine,
              ),
              await measure(
                "atrim=start=" +
                  (duration - 1) +
                  ":end=" +
                  (duration - 0.2) +
                  ",astats",
                engine,
              ),
            ]
          : [];
      return { log, head, mono, tail };
    }
    start = 15;
    span = parallel ? 82 : 65;
    progress(start, "测量响度与峰值");
    const [data, loudLog] = await Promise.all([
      details(),
      parallel ? measure(loudness) : null,
    ]);
    const { log } = data;
    const loud = JSON.parse(
      (loudLog ?? log).match(/\{\s*"input_i"[^}]*\}/)?.[0] || "null",
    );
    if (!loud || !log.includes("Overall")) throw Error(log.slice(-900));
    const overall = log.split("Overall").at(-1);
    const db = (txt, key) => {
      const value = txt
        .split(key + ": ")
        .at(1)
        ?.split(/\s/)[0];
      return value === "-inf" ? -Infinity : Number(value);
    };
    const rms = (txt) => db(txt.split("Overall").at(-1), "RMS level dB");
    const items = [];
    const add = (label, value, warn, manual = false) =>
      items.push({ label, value, level: warn ? (manual ? 2 : 1) : 0 });
    add("采样率", a.sample_rate + " Hz", Number(a.sample_rate) !== 48000);
    if (a.bit_rate && !/^(pcm_|flac|alac|wavpack)/.test(a.codec_name))
      add(
        "源音频码率",
        Math.floor(a.bit_rate / 1000) + " kbps",
        a.bit_rate < 192000,
        true,
      );
    const fmt = (n) =>
      Number.isFinite(n) ? n.toFixed(2) : n === -Infinity ? "−∞" : "—";
    const I = Number(loud.input_i),
      tp = Number(loud.input_tp);
    add(
      "综合响度（−18 ± 1）",
      loud.input_i + " LUFS",
      !(Math.abs(I + 18) <= 1),
      !Number.isFinite(I),
    );
    add("响度范围", loud.input_lra + " LU");
    add("真峰值（≤ −1）", loud.input_tp + " dBTP", tp > -1);
    const peak = db(overall, "Peak level dB"),
      dc = 20 * Math.log10(Math.abs(db(overall, "DC offset")));
    const head = db(data.head.split("Overall").at(-1), "Peak level dB");
    add("开头 20 ms 峰值", fmt(head) + " dBFS", head > -6);
    add(
      peak > 0 ? "疑似削波" : "采样峰值",
      fmt(peak) + " dBFS",
      peak > -0.1,
      true,
    );
    add("直流偏移", fmt(dc) + " dB", dc > -60);
    if (a.channels === 2 && rms(log) > -90) {
      const mono = rms(data.mono);
      const loss = rms(log) - mono,
        rho = 2 * 10 ** (-loss / 10) - 1;
      const ch = log.split("Overall")[0].split("Channel: ");
      const diff = Math.abs(rms(ch[1]) - rms(ch[2]));
      add(
        "声道相关",
        fmt(rho),
        rho < -0.2 || loss > 6 || (rho > 0.95 && rho < 0.999),
        true,
      );
      add(
        "合并衰减 / 左右电平差",
        fmt(loss) + " / " + fmt(diff) + " dB",
        loss > 3.5 || diff > 3,
        true,
      );
    }
    const silences = [];
    let pendingStart = null;
    for (const match of log.matchAll(
      /silence_(start|end):\s*([\d.]+)(?:\s*\|\s*silence_duration:\s*([\d.]+))?/g,
    )) {
      if (match[1] === "start") pendingStart = Number(match[2]);
      else {
        const end = Number(match[2]);
        const length = Number(match[3] ?? 0);
        silences.push({
          start: pendingStart ?? Math.max(0, end - length),
          end,
          duration: length || Math.max(0, end - (pendingStart ?? end)),
        });
        pendingStart = null;
      }
    }
    const firstSilence = silences[0];
    const headSilence =
      firstSilence && firstSilence.start <= 0.05 ? firstSilence.duration : 0;
    const tail = silences
      .filter((s) => Math.abs(duration - s.end) < 0.1)
      .at(-1);
    const tailSilence = tail ? tail.duration : 0;
    add("开头静音", fmt(headSilence) + " s", headSilence > HEAD_SILENCE_LIMIT);
    add("尾部静音", fmt(tailSilence) + " s", tailSilence > TAIL_SILENCE_LIMIT);
    let cut = false;
    if (duration >= 1) {
      const [last, before] = data.tail.map(rms);
      cut = last > -25 && last > before - 3;
      add(
        "末尾 200 ms",
        fmt(last) + " dBFS" + (cut ? "（疑似硬切）" : ""),
        cut,
        true,
      );
    }
    const level = Math.max(...items.map((i) => i.level));
    return {
      standard: QC_STANDARD,
      basis: QC_BASIS,
      items,
      level,
      status: ["质检通过", "可自动修复", "需人工处理"][level],
      duration,
      gain: Number.isFinite(I) ? -18 - I : 0,
      trimStart: headSilence > HEAD_SILENCE_LIMIT ? headSilence : 0,
      trimEnd: tailSilence > TAIL_SILENCE_LIMIT ? tailSilence : 0,
      format: [
        a.codec_name,
        a.profile,
        a.channels + " 声道",
        a.sample_rate + " Hz",
        a.bit_rate && Math.round(a.bit_rate / 1000) + " kbps",
      ]
        .filter(Boolean)
        .join("，"),
    };
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    if (wasmURL) URL.revokeObjectURL(wasmURL);
  }
}
