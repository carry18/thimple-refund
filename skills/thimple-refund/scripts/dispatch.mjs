#!/usr/bin/env node
// 按投送清单执行上传（只处理 确认=Y 的行）
// 用法：node bin/dispatch.mjs <投送清单.csv> [--dry-run]
import { chromium } from 'playwright';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { STATE_DIR, loadEnv, loginAndGotoWallet, uploadAttachments } from './lib/upload.mjs';

loadEnv();

const csvPath = process.argv[2];
if (!csvPath) {
  console.error('用法: node bin/dispatch.mjs <投送清单.csv> [--dry-run]');
  process.exit(1);
}
const dryRun = process.argv.includes('--dry-run');

/** 极简 CSV 解析：支持双引号包裹与转义 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const rows = parseCsv(readFileSync(csvPath, 'utf8'));
const header = rows.shift();
const idx = (name) => header.findIndex((h) => h.trim() === name);
const col = { file: idx('文件'), invoice: idx('发票号'), category: idx('分类'), confirm: idx('确认') };
if (Object.values(col).some((i) => i < 0)) {
  console.error('CSV 表头需包含：文件,发票号,分类,置信度,依据,确认');
  process.exit(1);
}

const baseDir = dirname(resolve(csvPath));
const jobs = rows
  .filter((r) => (r[col.confirm] || '').trim().toUpperCase() === 'Y')
  .map((r) => ({
    file: resolve(baseDir, r[col.file].trim()),
    invoice: r[col.invoice].trim(),
    category: r[col.category].trim() || '其他',
  }));

if (jobs.length === 0) {
  console.log('没有 确认=Y 的行，未执行任何上传');
  process.exit(0);
}
const bad = jobs.filter((j) => !j.invoice || !existsSync(j.file));
if (bad.length) {
  console.error('以下行缺少发票号或文件不存在：');
  for (const b of bad) console.error(`  ${b.file} → ${b.invoice || '(空)'}`);
  process.exit(1);
}

// 按 发票号+分类 分组，一次调用传多个文件
const groups = new Map();
for (const j of jobs) {
  const key = `${j.invoice}||${j.category}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(j.file);
}

console.log(`待投送 ${jobs.length} 个文件，分 ${groups.size} 组${dryRun ? '（dry-run）' : ''}`);
for (const [key, files] of groups) {
  const [invoice, category] = key.split('||');
  console.log(`  ${invoice} / ${category}: ${files.length} 个文件`);
}

if (dryRun) process.exit(0);

const browser = await chromium.launch({ channel: 'chrome', headless: false /* 强制有头 */ });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
let ok = 0;
let fail = 0;
try {
  await loginAndGotoWallet(page);
  for (const [key, files] of groups) {
    const [invoice, category] = key.split('||');
    try {
      const { before, after } = await uploadAttachments(page, invoice, category, files);
      console.log(`OK ${invoice} ${category}: ${before} → ${after}`);
      ok++;
    } catch (err) {
      console.error(`FAIL ${invoice} ${category}: ${err.message}`);
      fail++;
    }
  }
  await page.screenshot({ path: `${STATE_DIR}/dispatch-result.png`, fullPage: true });
} finally {
  await browser.close();
}
console.log(`完成：成功 ${ok} 组，失败 ${fail} 组`);
process.exit(fail ? 1 : 0);
