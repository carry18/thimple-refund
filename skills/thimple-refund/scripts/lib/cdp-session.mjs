// 常驻 Chrome 会话（CDP）：SSO 的 JSESSIONID 是会话级 cookie，新 context/profile 都保不住。
// 方案：Chrome 带 --remote-debugging-port 一直开着，登录一次；以后脚本 connectOverCDP 连同一个窗口。
// 用法：const {page} = await getPersistentPage(); ... 不要 browser.close()（会把浏览器关掉）。
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import net from 'node:net';
import { STATE_DIR, loadEnv, WSBX_MAP, loginAndGotoWallet, walletReady } from './upload.mjs';

export const CDP_PORT = Number(process.env.WSBX_CDP_PORT || 9333);
const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function portOpen(port, timeout = 500) {
  return new Promise((r) => {
    const s = net.connect(port, '127.0.0.1');
    let done = false;
    const end = (v) => { if (done) return; done = true; s.destroy(); r(v); };
    s.once('connect', () => end(true)); s.once('error', () => end(false)); s.setTimeout(timeout, () => end(false));
  });
}
async function waitPort(port, ms = 20000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (await portOpen(port)) return true; await new Promise(r => setTimeout(r, 300)); }
  return false;
}

/** 返回常驻 Chrome 的 page（已在票夹）。没有常驻 Chrome 就起一个并登录。 */
export async function getPersistentPage() {
  loadEnv();
  if (!(await portOpen(CDP_PORT))) {
    const profile = resolve(STATE_DIR, 'chrome-cdp-profile');
    mkdirSync(profile, { recursive: true });
    const child = spawn(CHROME, [
      `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check', 'about:blank',
    ], { detached: true, stdio: 'ignore' });
    child.unref();
    if (!(await waitPort(CDP_PORT))) throw new Error(`常驻 Chrome 未能在端口 ${CDP_PORT} 启动`);
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  const ctx = browser.contexts()[0];
  if (!ctx) throw new Error('CDP 浏览器没有可用的 context');
  const page = ctx.pages().find((p) => /wsbx\.tsinghua\.edu\.cn/.test(p.url())) || ctx.pages()[0] || await ctx.newPage();
  await page.goto(WSBX_MAP, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await loginAndGotoWallet(page);  // 已登录则直接进票夹；否则走统一认证
  return { browser, ctx, page };
}

/** 可选：给脚本用的二次确认——当前 page 是否真在票夹 */
export async function isWallet(page) { return walletReady(page).catch(() => false); }
