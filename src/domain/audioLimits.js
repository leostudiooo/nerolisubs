const MiB = 1024 ** 2;
export const maxWorkingAudioBytes = 128 * MiB;
export function checkSourceAudioSize(bytes) {
  if (bytes > 256 * MiB) throw Error("音频超过 256 MiB，请先压缩或分段");
}
export function checkAudioSize(bytes) {
  if (bytes > maxWorkingAudioBytes)
    throw Error("音频超过 128 MiB，请先压缩或分段");
}
export function checkAudioSpan(seconds, channels, rate, codec) {
  if (!Number.isFinite(seconds) || seconds <= 0)
    throw Error("无法确定音频时长");
  // Container durations can include encoder priming and the last padded frame.
  const padding = codec === "mp3" || codec === "aac" ? 0.15 : 0;
  if (seconds > 1800 + padding) throw Error("音频超过 30 分钟，请先分段");
  if (
    !Number.isInteger(channels) ||
    channels < 1 ||
    !Number.isFinite(rate) ||
    rate <= 0
  )
    throw Error("无法确定音频声道数或采样率");
  // Web Audio resamples to 48 kHz. Budget for the larger of source and output.
  if (
    Math.ceil(seconds * Math.max(rate, 48000)) * Math.max(channels, 2) * 4 >
    672 * MiB
  )
    throw Error("预计解码超过 672 MiB，请降低采样率、转为双声道或分段");
}
