#!/usr/bin/env node
/**
 * 无头字幕视频生成器 (Playwright + FFmpeg)
 *
 * 用法:
 *   node build.js <manifest.json>
 *
 * 环境变量:
 *   CHROME_PATH       指定本地 Chrome / Edge / Chromium 可执行文件路径
 *   FORCE_SW_ENCODE=1 强制使用 CPU (libx264) 软编码，跳过硬件编码器探测
 */

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { chromium } = require('playwright-core');

const I_TARGET = -18.0;
const TP_TARGET = -1.0;
const TP_LIMIT_LIN = Math.pow(10, TP_TARGET / 20);
const FADE = 0.05;
const HPF = 'highpass=f=20';

function findBrowserExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    // macOS
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    // Linux
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    // Windows
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined; // 交由 Playwright 默认缓存路径尝试
}

async function launchBrowser() {
  const executablePath = findBrowserExecutable();
  const gpuArgs = ['--enable-gpu-rasterization', '--ignore-gpu-blocklist'];
  try {
    return await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: gpuArgs
    });
  } catch (err) {
    console.warn(`  [!] GPU 参数启动浏览器失败 (${err.message})，回退至标准无头模式...`);
    return await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true
    });
  }
}

function getAvailableEncoders() {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' });
  return r.stdout || '';
}

function probeEncoderRuntime(vCodec, vArgs) {
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-nostats', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1:r=30',
    '-c:v', vCodec, ...vArgs,
    '-f', 'null', '-'
  ], { encoding: 'utf8' });
  return r.status === 0;
}

function selectEncoderProfiles() {
  const cpuProfile = {
    name: 'CPU Fallback (libx264 + aac)',
    vCodec: 'libx264',
    vArgs: [
      '-preset', 'medium', '-tune', 'stillimage',
      '-crf', '18', '-profile:v', 'high', '-level', '4.0',
      '-pix_fmt', 'yuv420p', '-fps_mode', 'cfr', '-r', '30'
    ],
    aCodec: 'aac'
  };

  if (process.env.FORCE_SW_ENCODE) {
    return { primary: cpuProfile, fallback: cpuProfile };
  }

  const encTxt = getAvailableEncoders();
  const hasAacAt = /\baac_at\b/.test(encTxt);
  const hwCandidates = [
    {
      name: 'Apple VideoToolbox (h264_videotoolbox)',
      vCodec: 'h264_videotoolbox',
      vArgs: ['-q:v', '75', '-profile:v', 'high', '-level', '4.0', '-allow_sw', '1', '-pix_fmt', 'yuv420p', '-fps_mode', 'cfr', '-r', '30']
    },
    {
      name: 'NVIDIA NVENC (h264_nvenc)',
      vCodec: 'h264_nvenc',
      vArgs: ['-preset', 'p5', '-cq', '18', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-fps_mode', 'cfr', '-r', '30']
    },
    {
      name: 'Intel QSV (h264_qsv)',
      vCodec: 'h264_qsv',
      vArgs: ['-global_quality', '18', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-fps_mode', 'cfr', '-r', '30']
    },
    {
      name: 'AMD AMF (h264_amf)',
      vCodec: 'h264_amf',
      vArgs: ['-rc', 'cqp', '-qp_i', '18', '-qp_p', '18', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-fps_mode', 'cfr', '-r', '30']
    }
  ];

  for (const cand of hwCandidates) {
    if (new RegExp(`\\b${cand.vCodec}\\b`).test(encTxt) && probeEncoderRuntime(cand.vCodec, cand.vArgs)) {
      return {
        primary: {
          ...cand,
          aCodec: hasAacAt ? 'aac_at' : 'aac'
        },
        fallback: cpuProfile
      };
    }
  }

  return { primary: cpuProfile, fallback: cpuProfile };
}

function buildFfmpegArgs({ concatFile, audioPath, af, totalDuration, output, profile }) {
  return [
    '-hide_banner', '-nostats', '-loglevel', 'error', '-y',
    '-f', 'concat', '-safe', '0', '-i', concatFile,
    '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', profile.vCodec, ...profile.vArgs,
    '-af', af,
    '-c:a', profile.aCodec, '-b:a', '256k', '-ar', '48000', '-ac', '2',
    '-t', totalDuration.toFixed(6),
    '-map_metadata', '-1', '-movflags', '+faststart',
    '-avoid_negative_ts', 'make_zero',
    output
  ];
}

function probeDuration(audioPath) {
  const out = execFileSync('ffprobe', [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    audioPath
  ], { encoding: 'utf8' });
  const info = JSON.parse(out);
  return parseFloat(info.format.duration);
}

function measureLoudness(audioPath) {
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-nostats', '-loglevel', 'info',
    '-i', audioPath,
    '-map', '0:a:0',
    '-af', `${HPF},ebur128=peak=true:framelog=quiet`,
    '-f', 'null', '-'
  ], { encoding: 'utf8' });
  const txt = r.stderr || '';
  const mI = txt.match(/I:\s*(-?[\d.]+)\s*LUFS/);
  const mTP = txt.match(/Peak:\s*(-?[\d.]+)\s*dBFS/);
  const mLRA = txt.match(/LRA:\s*(-?[\d.]+)\s*LU/);
  if (!mI || !mTP) {
    throw new Error('Failed to measure audio loudness:\n' + txt.slice(-800));
  }
  return {
    I: parseFloat(mI[1]),
    TP: parseFloat(mTP[1]),
    LRA: mLRA ? parseFloat(mLRA[1]) : 0
  };
}

function preLintSlides(slides, totalDuration) {
  const issues = [];
  for (let i = 0; i < slides.length; i++) {
    const cur = slides[i];
    const nextStart = i + 1 < slides.length ? slides[i + 1].start : totalDuration;
    const dur = nextStart - cur.start;
    if (dur < 3.0) {
      issues.push(`[W] 页 ${cur.id} 持续时间 ${dur.toFixed(2)}s < 3.0s`);
    }
    if (cur.type === 'lyric' && cur.lines && cur.lines.length > 4) {
      issues.push(`[W] 页 ${cur.id} 行数 ${cur.lines.length} > 4`);
    }
  }
  return issues;
}

async function main() {
  const arg = process.argv[2];
  if (!arg || arg === '-h' || arg === '--help') {
    console.log('用法: node generator/build.js <manifest.json>');
    console.log('示例: node generator/build.js examples/manifest.example.json');
    process.exit(arg ? 0 : 1);
  }

  const manifestPath = path.resolve(arg);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`找不到 Manifest 文件: ${manifestPath}`);
  }
  const manifestDir = path.dirname(manifestPath);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  // 支持相对于 manifest 文件所在目录的相对路径
  const audioPath = path.resolve(manifestDir, manifest.audio);
  const outputPath = path.resolve(manifestDir, manifest.output);
  if (!fs.existsSync(audioPath)) {
    throw new Error(`找不到音频文件: ${audioPath} (来自 manifest.audio: "${manifest.audio}")`);
  }

  const layouts = require('../src/layouts.json');
  const layout = manifest.layout ?? 'portrait';
  if (!Object.hasOwn(layouts, layout)) throw Error('无效的画面版式');
  const {width,height,stageWidth=width,stageHeight=height}=layouts[layout];
  const workDir = path.join(__dirname, '.build_tmp');
  const slidesDir = path.join(workDir, 'slides');
  fs.mkdirSync(slidesDir, { recursive: true });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  console.log(`=== 1. 读取音频信息 & 排版预检 ===`);
  const totalDuration = probeDuration(audioPath);
  console.log(`音频文件: ${audioPath}`);
  console.log(`音频总时长: ${totalDuration.toFixed(3)}s`);

  const slides = require('./timeline.cjs')(manifest.slides, totalDuration)

  const lintIssues = preLintSlides(slides, totalDuration);
  if (lintIssues.length === 0) {
    console.log(`排版预检通过: 共 ${slides.length} 页，换页间隔全部 ≥ 3s，单页均 ≤ 4 行`);
  } else {
    console.log(`排版预检提示:\n  ` + lintIssues.join('\n  '));
  }

  console.log(`\n=== 2. 无头 Chromium 渲染静态字幕页 ===`);
  const t0 = Date.now();
  const browser = await launchBrowser();
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1
  });
  const page = await context.newPage();
  const templateUrl = 'file://' + path.join(__dirname, 'template.html');
  await page.goto(templateUrl, { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: `html,body{width:${width}px;height:${height}px}.stage{width:${stageWidth}px;height:${stageHeight}px;transform-origin:top left;transform:scale(${width/stageWidth},${height/stageHeight})}` });
  await page.evaluate(() => document.fonts.ready);

  const concatLines = [];
  for (let i = 0; i < slides.length; i++) {
    const s = slides[i];
    const nextStart = i + 1 < slides.length ? slides[i + 1].start : totalDuration;
    const duration = nextStart - s.start;
    const imgPath = path.join(slidesDir, `slide_${String(i).padStart(2, '0')}_${s.id}.png`);

    const overflowInfo = await page.evaluate((slideData) => {
      window.renderSlide(slideData);
      const stage = document.getElementById('stage');
      return {
        scrollWidth: stage.scrollWidth,
        scrollHeight: stage.scrollHeight
      };
    }, { ...s, sourceVariant: s.sourceVariant || manifest.sourceVariant, fontVariant: s.fontVariant || manifest.fontVariant });

    if (overflowInfo.scrollWidth > stageWidth || overflowInfo.scrollHeight > stageHeight) {
      console.warn(`  [!] 页 ${s.id} 存在溢出: ${overflowInfo.scrollWidth}x${overflowInfo.scrollHeight}`);
    }

    await page.screenshot({ path: imgPath, type: 'png' });
    concatLines.push(`file '${imgPath.replace(/'/g, "'\\''")}'`);
    concatLines.push(`duration ${duration.toFixed(6)}`);
    console.log(`  [${String(i + 1).padStart(2, '0')}/${slides.length}] ${s.id.padEnd(14)} | ${s.start.toFixed(2).padStart(6)}s -> ${nextStart.toFixed(2).padStart(6)}s (${duration.toFixed(2).padStart(5)}s)`);
  }
  const lastImg = path.join(slidesDir, `slide_${String(slides.length - 1).padStart(2, '0')}_${slides[slides.length - 1].id}.png`);
  concatLines.push(`file '${lastImg.replace(/'/g, "'\\''")}'`);

  await browser.close();
  console.log(`渲染完成，耗时 ${((Date.now() - t0) / 1000).toFixed(2)}s`);

  const concatFile = path.join(workDir, 'slides.txt');
  fs.writeFileSync(concatFile, concatLines.join('\n') + '\n', 'utf8');

  console.log(`\n=== 3. 音频响度测量 (遵循 docs/av-quality-spec.md) ===`);
  const { I, TP, LRA } = measureLoudness(audioPath);
  const gain = I_TARGET - I;
  const prePeak = TP + gain;
  const limited = prePeak > TP_TARGET;
  const fadeOutSt = Math.max(0, totalDuration - FADE);
  const af = `${HPF},volume=${gain.toFixed(2)}dB,alimiter=limit=${TP_LIMIT_LIN.toFixed(4)}:attack=1:release=50:level=0,afade=t=in:st=0:d=${FADE},afade=t=out:st=${fadeOutSt.toFixed(3)}:d=${FADE}`;
  console.log(`原始响度: ${I.toFixed(2)} LUFS | 原始真峰值: ${TP.toFixed(2)} dBTP | LRA: ${LRA.toFixed(2)} LU`);
  console.log(`应用增益: ${gain >= 0 ? '+' : ''}${gain.toFixed(2)} dB -> 目标 ${I_TARGET} LUFS | Brickwall -1.0 dBTP (${limited ? '触发限幅' : '未触发'})`);

  const { primary, fallback } = selectEncoderProfiles();
  console.log(`\n=== 4. FFmpeg 合成母版 MP4 [${primary.name}] ===`);
  const t1 = Date.now();
  let enc = spawnSync('ffmpeg', buildFfmpegArgs({
    concatFile, audioPath, af, totalDuration, output: outputPath, profile: primary
  }), { encoding: 'utf8' });

  if (enc.status !== 0 && primary.vCodec !== fallback.vCodec) {
    console.warn(`  [!] 硬件编码 (${primary.vCodec}) 运行失败，自动回退至 CPU (${fallback.vCodec}):\n  ${(enc.stderr || '').trim().split('\n').slice(-3).join('\n  ')}`);
    enc = spawnSync('ffmpeg', buildFfmpegArgs({
      concatFile, audioPath, af, totalDuration, output: outputPath, profile: fallback
    }), { encoding: 'utf8' });
  }

  if (enc.status !== 0) {
    throw new Error('FFmpeg 合成失败:\n' + enc.stderr);
  }
  console.log(`合成完成 (${((Date.now() - t1) / 1000).toFixed(2)}s): ${outputPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
