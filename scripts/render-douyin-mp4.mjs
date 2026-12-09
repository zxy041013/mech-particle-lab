import { chromium } from 'playwright-core';
import ffmpegPath from 'ffmpeg-static';
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;
const DURATION_SEC = 30.0;
// 900 exact frames. Optional RENDER_FRAMES=60 renders only the first N frames (quick smoke test).
const TOTAL_FRAMES = Math.max(
  1,
  Math.min(Math.round(DURATION_SEC * FPS), Number(process.env.RENDER_FRAMES) || Infinity)
);

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'output');
// Optional RENDER_OUT=path/to/file.mp4 writes somewhere else instead of overwriting the tracked demo video
const OUT_MP4 = process.env.RENDER_OUT
  ? path.resolve(process.env.RENDER_OUT)
  : path.join(OUT_DIR, 'mechlab-douyin-16x9.mp4');
const TMP_WAV = path.join(OUT_DIR, '_soundtrack.wav');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(path.dirname(OUT_MP4), { recursive: true });

/**
 * Synthesizes a 30.0s studio stereo 44.1kHz WAV track with:
 * - Subtle atmospheric futuristic harmonic bed + minimal mechanical clock pulse
 * - Precision foley synced to exact storyboard timestamps (explode, backhand, finger snaps, vortex morphs, lock)
 */
function generateSynchronizedSoundtrackWav(outPath) {
  const sr = 44100;
  const totalSamples = Math.floor(DURATION_SEC * sr);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  // Deterministic noise helper for pneumatic whooshes & crisp finger snap transient
  let seed = 987654321;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };

  // 1. Subtle sci-fi ambient chord bed (D minor9 / A sus cinematic engineering vibe) + gentle 120 BPM pulse
  const freqs = [73.42, 110.0, 146.83, 220.0, 261.63, 329.63]; // D2, A2, D3, A3, C4, E4
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sr;
    const fadeIn = Math.min(1, t / 1.4);
    const fadeOut = Math.min(1, (DURATION_SEC - t) / 1.8);
    const env = fadeIn * fadeOut;

    // Gentle breathing pad
    let padL = 0;
    let padR = 0;
    for (let k = 0; k < freqs.length; k++) {
      const f = freqs[k];
      const mod = 1 + 0.002 * Math.sin(2 * Math.PI * (0.25 + k * 0.07) * t);
      const amp = k < 2 ? 0.055 : 0.022;
      const pan = 0.5 + 0.32 * Math.sin(k * 1.4 + t * 0.3);
      const s = Math.sin(2 * Math.PI * f * mod * t) * amp;
      padL += s * (1 - pan);
      padR += s * pan;
    }

    // Minimal crisp cyber-sub pulse every 0.5s (120 BPM)
    const beatPhase = (t % 0.5) / 0.5;
    const subPulse =
      Math.sin(2 * Math.PI * (55 + 42 * Math.exp(-beatPhase * 16)) * t) *
      Math.exp(-beatPhase * 11) *
      0.11;

    // Tiny mechanical hi-tick every 0.25s
    const tickPhase = (t % 0.25) / 0.25;
    const tick = Math.sin(2 * Math.PI * 2400 * t) * Math.exp(-tickPhase * 45) * 0.012;

    left[i] = (padL + subPulse + tick) * env;
    right[i] = (padR + subPulse + tick * 0.8) * env;
  }

  // Helper to layer synthesized foley events at exact timestamps
  const addSweep = (tStart, dur, f0, f1, amp, noiseAmt = 0.08) => {
    const i0 = Math.floor(tStart * sr);
    const len = Math.floor(dur * sr);
    let phase = 0;
    let lp = 0;
    for (let k = 0; k < len; k++) {
      const idx = i0 + k;
      if (idx < 0 || idx >= totalSamples) continue;
      const u = k / len;
      const freq = f0 * Math.pow(f1 / f0, u);
      phase += (2 * Math.PI * freq) / sr;
      const env = Math.sin(Math.PI * Math.pow(u, 0.7)) * Math.exp(-u * 1.6);
      lp = lp * 0.88 + rand() * 0.12;
      const sig = (Math.sin(phase) * (1 - noiseAmt) + lp * noiseAmt * 4.5) * amp * env;
      left[idx] += sig;
      right[idx] += sig * 0.96;
    }
  };

  const addFingerSnapAndVortex = (tSnap) => {
    // Realistic organic crisp finger snap transient (short resonant 1.8-3.4kHz impulse + low palm slap!)
    const i0 = Math.floor(tSnap * sr);
    const snapLen = Math.floor(0.065 * sr);
    let bp1 = 0;
    for (let k = 0; k < snapLen; k++) {
      const idx = i0 + k;
      if (idx < 0 || idx >= totalSamples) continue;
      const u = k / snapLen;
      const n = rand();
      bp1 = bp1 * 0.65 + n * 0.35;
      const click =
        (Math.sin(2 * Math.PI * 2350 * (k / sr)) * 0.55 +
          Math.sin(2 * Math.PI * 1420 * (k / sr)) * 0.35 +
          (n - bp1) * 0.9) *
        Math.exp(-u * 26);
      const palmThump = Math.sin(2 * Math.PI * 240 * (k / sr)) * Math.exp(-u * 18) * 0.35;
      const val = (click + palmThump) * 0.52;
      left[idx] += val;
      right[idx] += val;
    }
    // High-tech harmonic ping + 200k particle cosmic vortex sweep!
    addSweep(tSnap + 0.02, 0.24, 680, 1020, 0.16, 0.02);
    addSweep(tSnap + 0.08, 0.32, 990, 1320, 0.12, 0.02);
    addSweep(tSnap + 0.03, 0.95, 220, 760, 0.18, 0.24);
  };

  // Sync every single foley cue to DOUYIN_STORYBOARD timestamps!
  addSweep(0.05, 0.65, 140, 380, 0.16, 0.06);      // 0.0s Intro assemble lock
  addSweep(3.0, 0.60, 520, 140, 0.22, 0.22);       // 3.0s Gearbox open-palm explode whoosh
  addSweep(7.5, 0.72, 620, 220, 0.18, 0.08);       // 7.5s Backhand slow-mo time dilation dive
  addFingerSnapAndVortex(12.03);                   // 12.03s SNAP #1 => Inline-4 Engine vortex!
  addSweep(13.0, 0.32, 180, 440, 0.16, 0.05);      // 13.0s Inline-4 fist lock
  addSweep(16.2, 0.60, 500, 145, 0.22, 0.22);      // 16.2s Inline-4 open-palm explode
  addFingerSnapAndVortex(20.73);                   // 20.73s SNAP #2 => 6-Axis Robot Arm vortex!
  addSweep(21.75, 0.75, 260, 580, 0.17, 0.14);     // 21.75s Two-hand holographic spread
  addSweep(27.2, 0.45, 170, 460, 0.18, 0.06);      // 27.2s Final fist precision lock

  // Soft limiter + encode 16-bit PCM WAV
  const numChannels = 2;
  const dataBytes = totalSamples * numChannels * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * numChannels * 2, 28);
  buf.writeUInt16LE(numChannels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);

  let ptr = 44;
  for (let i = 0; i < totalSamples; i++) {
    const sL = Math.tanh(left[i] * 1.15);
    const sR = Math.tanh(right[i] * 1.15);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sL * 32767))), ptr);
    ptr += 2;
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sR * 32767))), ptr);
    ptr += 2;
  }

  fs.writeFileSync(outPath, buf);
}

/**
 * Locate a Chromium-based browser for headless rendering.
 * Order: CHROME_PATH env var -> per-OS Chrome / Edge / Chromium install locations.
 */
function findBrowserExecutable() {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv) {
    if (fs.existsSync(fromEnv)) return fromEnv;
    throw new Error(`CHROME_PATH 指向的浏览器不存在：${fromEnv}`);
  }

  const env = process.env;
  const candidates =
    process.platform === 'win32'
      ? [
          env.PROGRAMFILES && path.join(env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
          env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          env.PROGRAMFILES && path.join(env.PROGRAMFILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/usr/bin/microsoft-edge',
          ];

  const found = candidates.filter(Boolean).find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(
      '未找到 Chrome / Edge / Chromium。请安装其中之一，或设置环境变量 CHROME_PATH 指向浏览器可执行文件。'
    );
  }
  return found;
}

/**
 * GPU backend for WebGL2 in headless mode: D3D11 on Windows, Metal on macOS, Chrome's default elsewhere.
 * Override with ANGLE_BACKEND (e.g. `swiftshader` for software rendering on a GPU-less Linux box / CI).
 */
function angleArgs() {
  const backend =
    process.env.ANGLE_BACKEND ||
    (process.platform === 'win32' ? 'd3d11' : process.platform === 'darwin' ? 'metal' : '');
  if (!backend) return [];
  const args = ['--use-gl=angle', `--use-angle=${backend}`];
  // Recent Chrome only allows software WebGL with an explicit opt-in flag
  if (backend === 'swiftshader') args.push('--enable-unsafe-swiftshader');
  return args;
}

/**
 * Use MECHLAB_URL if given (e.g. an already running `npm run dev`); otherwise start a private
 * Vite dev server for this render so `npm run render:douyin` works on its own.
 */
async function resolveAppUrl() {
  if (process.env.MECHLAB_URL) {
    return { baseUrl: process.env.MECHLAB_URL, close: async () => {} };
  }
  const server = await createServer({
    root: ROOT,
    logLevel: 'warn',
    server: { host: '127.0.0.1', port: 5174, strictPort: false },
  });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local?.[0];
  if (!baseUrl) {
    await server.close();
    throw new Error('Vite 开发服务器启动失败（没有可用的本地地址）');
  }
  return { baseUrl, close: () => server.close() };
}

async function main() {
  console.log('1/3 Generating 30s synchronized mechanical foley & ambient soundtrack...');
  generateSynchronizedSoundtrackWav(TMP_WAV);

  const app = await resolveAppUrl();
  let browser;
  try {
    await renderFrames(app.baseUrl, (b) => {
      browser = b;
    });
  } finally {
    if (browser) await browser.close().catch(() => {});
    await app.close().catch(() => {});
    fs.rmSync(TMP_WAV, { force: true });
  }

  const stat = fs.statSync(OUT_MP4);
  console.log(`3/3 DONE! Exported ${OUT_MP4} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
}

async function renderFrames(baseUrl, onBrowser) {
  const executablePath = findBrowserExecutable();
  console.log(`2/3 Launching headless ${path.basename(executablePath)} (1920x1080) & ffmpeg encoder...`);
  console.log(`    App: ${baseUrl}`);
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: [
      ...angleArgs(),
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      `--window-size=${WIDTH},${HEIGHT}`,
    ],
  });
  onBrowser(browser);

  const context = await browser.newContext({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[Browser Error]', msg.text());
  });

  const target = new URL(baseUrl);
  target.searchParams.set('virtualShow', '1');
  target.searchParams.set('manualStep', '1');
  await page.goto(target.toString(), {
    waitUntil: 'networkidle',
  });
  await page.waitForFunction(() => window.__mechReady === true, { timeout: 20000 });

  // Hide the recording trigger button inside the exported Douyin video for pure studio polish
  await page.addStyleTag({
    content: `.recorder-menu-wrap { display: none !important; }`,
  });

  // Spawn ffmpeg receiving raw MJPEG frame stream on stdin + WAV soundtrack => H.264 MP4
  const ffmpegArgs = [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-framerate', String(FPS),
    '-i', 'pipe:0',
    '-i', TMP_WAV,
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '21',
    '-maxrate', '12M',
    '-bufsize', '24M',
    '-pix_fmt', 'yuv420p',
    '-r', String(FPS),
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '44100',
    '-movflags', '+faststart',
    '-shortest',
    OUT_MP4,
  ];

  const ffmpeg = spawn(ffmpegPath, ffmpegArgs, { stdio: ['pipe', 'inherit', 'pipe'] });
  let ffmpegErr = '';
  ffmpeg.stderr.on('data', (chunk) => {
    ffmpegErr += chunk.toString();
  });

  const ffmpegDone = new Promise((resolve, reject) => {
    ffmpeg.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}:\n${ffmpegErr.slice(-1200)}`));
    });
    ffmpeg.on('error', reject);
  });

  // Use raw CDP Page.captureScreenshot for maximum speed (~2x faster than page.screenshot wrapper)
  const cdp = await context.newCDPSession(page);
  const dt = 1 / FPS;
  const t0 = Date.now();

  for (let f = 0; f < TOTAL_FRAMES; f++) {
    await page.evaluate((stepDt) => window.__stepFrame(stepDt), dt);
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 94,
    });
    const jpgBuf = Buffer.from(data, 'base64');

    if (!ffmpeg.stdin.write(jpgBuf)) {
      await new Promise((r) => ffmpeg.stdin.once('drain', r));
    }

    if ((f + 1) % 150 === 0 || f === TOTAL_FRAMES - 1) {
      const pct = (((f + 1) / TOTAL_FRAMES) * 100).toFixed(0);
      const sec = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`  Rendered frame ${f + 1}/${TOTAL_FRAMES} (${pct}%) in ${sec}s`);
    }
  }

  ffmpeg.stdin.end();
  await ffmpegDone;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
