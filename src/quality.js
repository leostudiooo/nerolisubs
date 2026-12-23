import { FFmpeg } from "@ffmpeg/ffmpeg";
import core from "@ffmpeg/core?url";
export async function inspect(file, signal, repair, progress = () => {}) {
  const ff = new FFmpeg();
  let wasmURL;
  const stop = () => ff.terminate();
  signal.addEventListener("abort", stop);
  try {
    progress(2, "加载质检引擎");
    const response = await fetch("/qc-0.13.0.wasm.bin", { signal });
    if (!response.ok) throw Error("FFmpeg download failed");
    const binary = await new Response(
      response.body.pipeThrough(new DecompressionStream("gzip")),
    ).arrayBuffer();
    signal.throwIfAborted();
    wasmURL = URL.createObjectURL(
      new Blob([binary], { type: "application/wasm" }),
    );
    await ff.load({ coreURL: new URL(core, location.href).href, wasmURL });
    progress(10, "读取音频");
    await ff.writeFile("audio", new Uint8Array(await file.arrayBuffer()));
    let start = 12,
      span = 0;
    ff.on("progress", ({ progress: f }) => {
      if (span && f >= 0 && f <= 1) progress(start + span * f);
    });
    if (repair) {
      span = 85;
      progress(start, "修复音频");
      const fade = Math.max(0, repair.duration - 0.05);
      const filter = [
        "highpass=f=20",
        "volume=" + repair.gain.toFixed(2) + "dB",
        "alimiter=limit=0.8913:attack=1:release=50:level=0:latency=1",
        "afade=t=in:d=0.05",
        "afade=t=out:st=" + fade + ":d=0.05",
        "aresample=48000",
      ].join(",");
      if (
        await ff.exec([
          "-i",
          "audio",
          "-map",
          "0:a:0",
          "-af",
          filter,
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
          "fixed.m4a",
        ])
      )
        throw Error("修复失败");
      return new File(
        [await ff.readFile("fixed.m4a")],
        file.name.replace(/\.[^.]+$/, "") + ".fixed.m4a",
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
    const a = info.streams[0],
      duration = Number(a.duration || info.format.duration);
    async function measure(filter) {
      if (filter.startsWith("silencedetect")) {
        start = 15;
        span = 55;
        progress(start, "测量响度与峰值");
      } else if (filter.startsWith("pan")) {
        start = 73;
        span = 10;
        progress(start, "检查声道");
      } else if (filter.includes("start=")) {
        start = filter.includes(":end=") ? 92 : 84;
        span = 7;
        progress(start, "检查结尾");
      } else {
        start = 70;
        span = 2;
        progress(start, "检查起音");
      }
      lines = [];
      if (
        await ff.exec([
          "-hide_banner",
          "-nostats",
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
        throw Error(lines.slice(-8).join("\n"));
      return lines.join("\n");
    }
    const log = await measure(
      "silencedetect=noise=-70dB:d=0.15,astats=metadata=0,loudnorm=I=-18:TP=-1:LRA=11:print_format=json",
    );
    const loud = JSON.parse(log.match(/\{\s*"input_i"[^}]*\}/)?.[0] || "null");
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
    const head = db(
      (await measure("atrim=end=0.02,astats")).split("Overall").at(-1),
      "Peak level dB",
    );
    add("开头 20 ms 峰值", fmt(head) + " dBFS", head > -6);
    add(
      peak > 0 ? "疑似削波" : "采样峰值",
      fmt(peak) + " dBFS",
      peak > -0.1,
      true,
    );
    add("直流偏移", fmt(dc) + " dB", dc > -60);
    if (a.channels === 2 && rms(log) > -90) {
      const mono = rms(await measure("pan=mono|c0=0.5*c0+0.5*c1,astats"));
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
    const tail = [
      ...log.matchAll(
        /silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g,
      ),
    ].at(-1);
    const silence =
      tail && Math.abs(duration - Number(tail[1])) < 0.1 ? Number(tail[2]) : 0;
    add("尾部静音", fmt(silence) + " s", silence > 2, true);
    let cut = false;
    if (duration >= 1) {
      const last = rms(
        await measure("atrim=start=" + (duration - 0.2) + ",astats"),
      );
      const before = rms(
        await measure(
          "atrim=start=" +
            (duration - 1) +
            ":end=" +
            (duration - 0.2) +
            ",astats",
        ),
      );
      cut = last > -25 && last > before - 3;
      add(
        "末尾 200 ms",
        fmt(last) + " dBFS" + (cut ? " · 疑似硬切" : ""),
        cut,
        true,
      );
    }
    const level = Math.max(...items.map((i) => i.level));
    return {
      items,
      level,
      status: ["质检通过", "可自动修复", "需人工处理"][level],
      duration,
      gain: Number.isFinite(I) ? -18 - I : 0,
      format: [
        a.codec_name,
        a.profile,
        a.channels + " 声道",
        a.sample_rate + " Hz",
        a.bit_rate && Math.round(a.bit_rate / 1000) + " kbps",
      ]
        .filter(Boolean)
        .join(" · "),
    };
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    if (wasmURL) URL.revokeObjectURL(wasmURL);
  }
}
