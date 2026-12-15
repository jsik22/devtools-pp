// 끝에서 끝 시험용: 임시 프로필의 Chrome 을 띄우고 파이프로 DevTools Protocol 을 주고받는다.
// 바깥 라이브러리를 쓰지 않는다. Chrome 이 없으면 chromePath() 가 null 이고 시험은 건너뛴다.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAC = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];
const NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];

export function chromePath() {
  const given = process.env.DTPP_CHROME;
  if (given) return fs.existsSync(given) ? given : null;
  for (const p of MAC) if (fs.existsSync(p)) return p;
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const name of NAMES) {
      const p = path.join(dir, name);
      if (dir && fs.existsSync(p)) return p;
    }
  }
  return null;
}

const FLAGS = [
  '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps',
  '--disable-client-side-phishing-detection', '--disable-domain-reliability', '--no-pings',
  '--metrics-recording-only', '--disable-breakpad', '--use-mock-keychain', '--password-store=basic',
  '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication',
  // 확장을 프로토콜로 올리고, 탭마다 DevTools 를 열어 패널을 볼 수 있게 한다
  '--enable-unsafe-extension-debugging', '--auto-open-devtools-for-tabs',
  // 화면이 꺼졌거나 창이 가려져도 패널이 그려지게 한다(가려진 창은 requestAnimationFrame 이 멈춘다)
  '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  '--window-size=1100,760', '--window-position=60,60',
];

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fn 이 참을 돌려줄 때까지 기다린다. 끝내 안 되면 던진다.
export async function until(fn, timeout = 8000, what = 'condition') {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    try { last = await fn(); if (last) return last; } catch (error) { last = error; }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${last instanceof Error ? last.message : JSON.stringify(last)}`);
    await sleep(100);
  }
}

function createCdp(proc) {
  const out = proc.stdio[3];
  const inp = proc.stdio[4];
  let seq = 0;
  const pending = new Map();
  const handlers = new Set();
  let parts = [];

  inp.on('data', (chunk) => {
    let from = 0;
    for (;;) {
      const end = chunk.indexOf(0, from);
      if (end < 0) { parts.push(chunk.subarray(from)); break; }
      parts.push(chunk.subarray(from, end));
      const text = Buffer.concat(parts).toString('utf8');
      parts = [];
      from = end + 1;
      let msg;
      try { msg = JSON.parse(text); } catch { continue; }
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject, method, timer } = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of handlers) fn(msg.method, msg.params, msg.sessionId);
      }
    }
  });

  return {
    send(method, params = {}, sessionId) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method}: no answer in 15s`)); }, 15000);
        pending.set(id, { resolve, reject, method, timer });
        out.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
      });
    },
    on(fn) { handlers.add(fn); return () => handlers.delete(fn); },
    failAll(reason) {
      for (const { reject, timer, method } of pending.values()) { clearTimeout(timer); reject(new Error(`${method}: ${reason}`)); }
      pending.clear();
    },
  };
}

// extensionDir 의 확장을 올린 Chrome. DevTools 는 따로 뜬 창으로 열린다(패널이 넓게 보이도록).
export async function launchChrome({ extensionDir }) {
  const exe = chromePath();
  if (!exe) throw new Error('Chrome not found (set DTPP_CHROME)');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dtpp-e2e-'));
  fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
    credentials_enable_service: false,
    profile: { password_manager_enabled: false },
    devtools: { preferences: { currentDockState: '"undocked"' } },
    download: { default_directory: path.join(profile, 'downloads') },   // 내려받기가 사용자의 폴더로 가지 않게
  }));

  const proc = spawn(exe, [...FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const cdp = createCdp(proc);
  let closed = false;
  proc.on('exit', () => { closed = true; cdp.failAll('Chrome exited'); });

  async function close() {
    if (!closed) {
      try { await Promise.race([cdp.send('Browser.close'), sleep(2000)]); } catch { /* 이미 닫혔다 */ }
      await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]);
      if (!closed) proc.kill('SIGKILL');
    }
    await sleep(200);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }

  try {
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.resolve(extensionDir) });
    return { cdp, extensionId: id, profile, close, targets: async () => (await cdp.send('Target.getTargets', { filter: [{}] })).targetInfos };
  } catch (error) {
    await close();
    throw error;
  }
}
