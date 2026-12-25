#!/usr/bin/env node
// 上传附件；用法：node bin/upload.mjs <发票号> <分类> <文件1> [文件2 ...]
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { STATE_DIR, loadEnv, loginAndGotoWallet, uploadAttachments } from './lib/upload.mjs';

loadEnv();

const [invoice, category, ...rest] = process.argv.slice(2);
if (!invoice || !category || rest.length === 0) {
  console.error('用法: node bin/upload.mjs <发票号> <明细清单|通知|审批表|其他> <文件...>');
  process.exit(1);
}
const files = rest.map((f) => resolve(f));
const missing = files.filter((f) => !existsSync(f));
if (missing.length) {
  console.error('文件不存在:', missing.join(', '));
  process.exit(1);
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
try {
  await loginAndGotoWallet(page);
  const { before, after } = await uploadAttachments(page, invoice, category, files);
  await page.screenshot({ path: `${STATE_DIR}/upload-result.png`, fullPage: true });
  console.log(`OK ${invoice} ${category}: 附件 ${before} → ${after}`);
} finally {
  await browser.close();
}
