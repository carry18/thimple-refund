// 复用登录会话：把浏览器 cookie/localStorage 存 STATE_DIR/auth.json，
// 下次 newContext({storageState}) 直接进入票夹，不用每次都走统一认证。
// 会话过期会自动回退 password 登录并刷新 auth.json。
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { STATE_DIR, loadEnv, loginAndGotoWallet } from './upload.mjs';

export function authFile() { return resolve(STATE_DIR, 'auth.json'); }

export async function launchSavedSession({ headless = false, viewport = { width: 1600, height: 1000 }, forceLogin = false } = {}) {
  loadEnv();
  const file = authFile();
  const browser = await chromium.launch({ channel: 'chrome', headless });
  const reusable = !forceLogin && existsSync(file);
  const ctx = await browser.newContext({ viewport, ...(reusable ? { storageState: file } : {}) });
  const page = await ctx.newPage();
  await loginAndGotoWallet(page);   // 有效会话直接进票夹；过期则自动重新登录
  await ctx.storageState({ path: file });  // 刷新会话（滑动过期）
  return { browser, ctx, page, authFile: file, reused: reusable };
}
