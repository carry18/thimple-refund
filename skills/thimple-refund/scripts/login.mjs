#!/usr/bin/env node
// 登录并停在票夹；用法：node bin/login.mjs
import { chromium } from 'playwright';
import { STATE_DIR, loadEnv, loginAndGotoWallet } from './lib/upload.mjs';

loadEnv();
if (!process.env.INFO_USER || !process.env.INFO_PASS) {
  console.error(`缺少凭据：请在 ${STATE_DIR}/.env 填写 INFO_USER / INFO_PASS`);
  process.exit(1);
}

const browser = await chromium.launch({ channel: 'chrome', headless: false /* 强制有头 */ });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
try {
  await loginAndGotoWallet(page);
  console.log('OK', page.url());
  await ctx.storageState({ path: `${STATE_DIR}/auth.json` });
} finally {
  await browser.close();
}
