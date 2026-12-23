function surface(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext("2d");
}
async function decode(data) {
  if (
    typeof data !== "string" ||
    !/^data:image\/(jpeg|png|webp);base64,/i.test(data)
  )
    throw Error("请选择 JPEG、PNG 或 WebP 图片");
  const img = new Image();
  img.src = data;
  await img.decode();
  return img;
}
export async function readBackground(file) {
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  await decode(data);
  return data;
}
function mask(ctx, w, h) {
  const layer = surface(w, h);
  for (const [radius, start, end] of [
    [6, 0.45, 0.69],
    [13, 0.22, 0.5],
    [24, 0, 0.3],
  ]) {
    layer.clearRect(0, 0, w, h);
    layer.save();
    layer.filter = "blur(" + radius + "px)";
    layer.drawImage(ctx.canvas, 0, 0);
    layer.globalCompositeOperation = "destination-in";
    layer.filter = "none";
    const fade = layer.createLinearGradient(0, start * h, 0, end * h);
    fade.addColorStop(0, "black");
    fade.addColorStop(1, "transparent");
    layer.fillStyle = fade;
    layer.fillRect(0, 0, w, h);
    layer.restore();
    ctx.drawImage(layer.canvas, 0, 0);
  }
  // Fixed three-couplet coverage, including during instrumental passages.
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  for (let i = 0; i <= 200; i++) {
    const y = i / 200;
    const alpha = 0.63 * Math.exp(-0.52 * y - 0.19 * (y / 0.451984) ** 5);
    shade.addColorStop(y, "rgba(0,0,0," + alpha + ")");
  }
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
}
export function backgroundCache(w, h) {
  let src, image, key, canvas;
  return async (bg) => {
    if (!bg?.data || w < h) {
      src = image = canvas = key = null;
      return;
    }
    const { data, mask: enabled = true, x = 50, y = 50, brightness = 100 } = bg;
    const settings = JSON.stringify([enabled, x, y, brightness]);
    if (src !== data) {
      src = data;
      image = decode(data);
      key = null;
    }
    if (settings === key) return canvas;
    const img = await image;
    const ctx = surface(w, h);
    ctx.fillStyle = "black";
    ctx.fillRect(0, 0, w, h);
    const scale = Math.max(w / img.width, h / img.height);
    const width = img.width * scale,
      height = img.height * scale;
    const fraction = (n) => Math.max(0, Math.min(100, Number(n))) / 100;
    ctx.globalAlpha = fraction(brightness);
    ctx.drawImage(
      img,
      (w - width) * fraction(x),
      (h - height) * fraction(y),
      width,
      height,
    );
    ctx.globalAlpha = 1;
    if (enabled) mask(ctx, w, h);
    if (src === data) {
      canvas = ctx.canvas;
      key = settings;
    }
    return ctx.canvas;
  };
}
