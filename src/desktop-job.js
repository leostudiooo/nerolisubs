import { packProject } from "./archive.js";
import { workingReport } from "./core.js";
import { createStage, layouts } from "./stage";
export function runDesktopJob(invoke) {
  return import("./movie.js")
    .then(async ({ renderMovie }) => {
      const { cues, meta, action, at, acceptRisk, out } =
        await invoke("render_plan");
      if (action === "preview") {
        const layout = layouts[meta.layout];
        const canvas = document.createElement("canvas");
        canvas.width = layout.width;
        canvas.height = layout.height;
        const stage = await createStage(layout);
        const items = cues.filter((c) => c.start <= at && at < c.end);
        await stage.prepare(items, meta);
        const over = await stage.paint(canvas.getContext("2d"), items, meta);
        await invoke("preview_warning", { over });
        const png = await new Promise((resolve) => canvas.toBlob(resolve));
        stage.remove();
        return invoke("render_save", new Uint8Array(await png.arrayBuffer()));
      }
      const audio = meta.audioBase64
        ? new File(
            [
              Uint8Array.fromBase64
                ? Uint8Array.fromBase64(meta.audioBase64)
                : Uint8Array.from(atob(meta.audioBase64), (c) =>
                    c.charCodeAt(0),
                  ),
            ],
            meta.audio?.split("/").pop() || "song.wav",
          )
        : new Blob([await invoke("render_audio")]);
      if (action === "qc" || action === "fix") {
        const { inspect } = await import("./quality");
        const signal = new AbortController().signal;
        const result = await inspect(audio, signal, null);
        if (action === "qc") return invoke("report", { value: result });
        if (result.level === 2 && !acceptRisk)
          throw Error("存在人工处理项，请先运行 qc，确认后添加 --accept-risk");
        if (result.items.some((i) => i.level === 1)) {
          const fixed = await inspect(audio, signal, result);
          meta.audio = "./" + fixed.name;
          meta.audioType = fixed.type;
          meta.audioBase64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.onerror = reject;
            reader.readAsDataURL(fixed);
          });
          meta.quality = workingReport(result);
        } else meta.quality = result;
        return invoke(
          "render_save",
          /\.nsubs$/i.test(out)
            ? packProject(meta)
            : new TextEncoder().encode(JSON.stringify(meta)),
        );
      }
      const video = await renderMovie(audio, cues, meta, () => {}, meta.layout);
      await invoke("render_save", new Uint8Array(await video.arrayBuffer()));
    })
    .catch((error) => invoke("render_error", { message: String(error) }));
}
