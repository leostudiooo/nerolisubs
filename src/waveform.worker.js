import { waveform } from "./waveform.js";

self.onmessage = ({ data: { channels, rate } }) => {
  const result = waveform(channels, rate);
  self.postMessage(result, [
    ...new Set([result.left.buffer, result.right.buffer]),
  ]);
};
