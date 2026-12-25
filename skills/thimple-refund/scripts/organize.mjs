#!/usr/bin/env node
// 梳理材料 → 投送清单.csv（本地分析，不改动任何原始文件）
// 用法：node bin/organize.mjs <材料文件夹> [--invoices invoices.json] [--out 投送清单.csv]
import { resolve, basename, dirname } from 'node:path';
import { existsSync, writeFileSync } from 'node:fs';
import { STATE_DIR } from './lib/paths.mjs';
import { buildManifest, detectStructure } from './lib/organize.mjs';
import { reportMissingTools } from './lib/tools.mjs';
import { loadRoster, rosterFromInvoices, isName } from './lib/roster.mjs';
import { buildTeamClusters } from './lib/teams.mjs';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const materialsDir = args[0];
if (!materialsDir || materialsDir.startsWith('--')) {
  console.error('用法: node bin/organize.mjs <材料文件夹> [--invoices invoices.json] [--out 投送清单.csv]');
  process.exit(1);
}
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const invoicesFile = resolve(opt('invoices', `${STATE_DIR}/invoices.json`));
const outFile = resolve(opt('out', `${STATE_DIR}/投送清单.csv`));
const rosterFile = opt('roster', '');
if (!existsSync(invoicesFile)) {
  console.error(`找不到发票清单 ${invoicesFile}，先运行：node bin/invoices.mjs`);
  process.exit(1);
}

reportMissingTools(console);
const invoices = JSON.parse(readFileSync(invoicesFile, 'utf8'));

// 名单：优先用外部文件；没给或给的文件里没解析出人名 → 从发票内容自动重建
let roster;
if (rosterFile) {
  roster = loadRoster(rosterFile);
  console.log(`名单来源：${rosterFile}（${roster.names.length} 人）`);
  if (!roster.names.length) {
    console.log('  该文件未解析出人名，改用发票内容自动重建');
    roster = rosterFromInvoices(invoices);
  }
} else {
  roster = rosterFromInvoices(invoices);
  console.log(`未提供名单（--roster），已从发票内容自动重建：${roster.names.length} 人`);
}
if (roster.names.length) console.log('  ' + roster.names.join('、'));
const structure = detectStructure(resolve(materialsDir), invoices, roster.names);
const modeText = {
  'by-invoice': '按发票号分目录（结构完整，直接采用）',
  'by-person': '按人名/行程分目录（结构可用，目录名作线索）',
  'by-content': '目录名无信息，靠文件内容识别',
  flat: '单层平铺，靠文件内容识别',
}[structure.mode];
console.log(`结构识别：${modeText}`);
for (const d of structure.dirs) {
  console.log(`  ${d.dir} → ${d.owner || '(待识别)'}  ${d.basis}`);
}

const { total, stats, results } = buildManifest({
  materialsDir: resolve(materialsDir), invoicesFile, outFile, rosterNames: roster.names,
});

// 支队归组（无名单/乱目录时用）：按乘车日期聚簇 → 队内按票面姓名归人 → 材料跟发票
try {
  const teamInfo = buildTeamClusters(results, invoices);
  writeFileSync(resolve(dirname(outFile), '支队归组.json'), JSON.stringify(teamInfo, null, 2));
  console.log('\n按日期支队归组（支队归组.json）：');
  for (const t of teamInfo.teams) {
    console.log(`  支队 ${t.id}｜${t.label}｜发票 ${t.invoiceCount} 张｜材料 ${t.materialCount} 份｜票面姓名 ${t.persons.length} 人：${t.persons.join('、')}`);
  }
  if (teamInfo.unassignedInvoiceNos.length) {
    console.log(`  未归日期簇发票 ${teamInfo.unassignedInvoiceNos.length} 张（无日期锚点，如保险；单独上传不影响）`);
  }
} catch (err) { console.log(`  · 支队归组跳过：${err.message}`); }

console.log(`\n扫描 ${total} 个文件 → ${outFile}`);
console.log('置信度分布:', JSON.stringify(stats));
for (const r of results) {
  const target = r.invoice ? r.invoice['发票号'] : '(未匹配)';
  const invPerson = r.invoice ? String((r.invoice['发票内容'] || r.invoice['内容'] || '')).split('-')[0].trim() : '';
  const ownerName = isName(r.person) ? r.person : (isName(invPerson) ? invPerson : '');
  const owner = ownerName ? ` [${ownerName}]` : '';
  const why = r.invoice ? '' : `  ← ${r.why}`;
  console.log(`  [${r.confidence}] ${basename(r.file)} → ${target}${owner} / ${r.category}${why}`);
}
const invoiceFiles = results.filter((r) => r.skip);
const pending = results.filter((r) => !r.skip && (!r.invoice || r.confidence !== '高')).length;
if (invoiceFiles.length) {
  console.log(`\n其中 ${invoiceFiles.length} 个是发票源文件（应走 upload-invoice.mjs 上传，不参与材料匹配）`);
}
console.log(`\n待人工确认 ${pending} 行：打开 CSV 核对，把确认无误的行改为 确认=Y`);
console.log('然后运行：node bin/dispatch.mjs 投送清单.csv --dry-run（预览）/ 去掉 --dry-run 执行');
