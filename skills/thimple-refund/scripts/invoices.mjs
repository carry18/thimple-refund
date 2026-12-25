#!/usr/bin/env node
// 导出发票清单到 invoices.json；用法：node bin/invoices.mjs [输出路径]
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { STATE_DIR, loadEnv, loginAndGotoWallet, listInvoices } from './lib/upload.mjs';

loadEnv();
const out = resolve(process.argv[2] || `${STATE_DIR}/invoices.json`);

const browser = await chromium.launch({ channel: 'chrome', headless: false /* 强制有头 */ });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
try {
  await loginAndGotoWallet(page);
  const invoices = await listInvoices(page);
  for (const inv of invoices) {
    const m = /明细及附件\s*(\d+)?/.exec(inv['操作'] || '');
    inv['附件数'] = m && m[1] ? Number(m[1]) : 0;
  }
  writeFileSync(out, JSON.stringify(invoices, null, 2));
  console.log(`OK ${invoices.length} 张发票 → ${out}`);
} finally {
  await browser.close();
}
