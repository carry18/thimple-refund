#!/usr/bin/env node
// 本地核对名单：把 pipeline-report.json / recheck-report.json / invoices.json 汇成逐票可读名单
// → 本地核对名单.md / 本地核对名单.csv
// 用法: node make-check-list.mjs [--out <输出目录>] [--title <标题>]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const args = process.argv.slice(2);
const arg = (name, def) => (args.includes(name) ? args[args.indexOf(name) + 1] : def);
const OUT = resolve(arg('--out', process.env.WSBX_STATE_DIR || process.cwd()));
const j = (name, def) => { const p = join(OUT, name); if (!existsSync(p)) return def; try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return def; } };

const report = j('pipeline-report.json', []) || [];
const recheck = j('recheck-report.json', null);
const invoices = j('invoices.json', []) || [];
const meta = j('批次信息.json', {}) || {};
const byNo = new Map(invoices.map((i) => [String(i.发票号 || '').replace(/\s/g, ''), i]));

import { finalChecks } from './lib/final-check.mjs';
const finals=finalChecks(report,recheck);
const ups=finals.map(x=>x.upload || {...x.initial,invoiceNo:x.no,verdict:'无本轮上传记录'});
const checks = report.filter((r) => r.阶段 === '核对');
const reByFile = new Map(finals.map(x=>[x.file,x.retry]));

function invNoOf(rec) {
  if (rec.invoiceNo) return String(rec.invoiceNo).replace(/\s/g, '');
  const c = checks.find((x) => x.file === rec.file);
  const d = (c?.detail || []).find((x) => x.字段 === '发票号');
  return d?.PDF ? String(d.PDF).replace(/\s/g, '') : '';
}
function kindOf(content) {
  const c = String(content || '');
  if (/住宿/.test(c)) return '住宿';
  if (/机票|航空|行程单|经济舱|公务舱|头等舱/.test(c)) return '机票';
  if (/铁路|二等座|一等座|二等卧|动卧|硬卧|软卧|硬座/.test(c)) return '铁路';
  return '交通';
}
const fmt = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const rows = ups.map((u, i) => {
  const no = invNoOf(u);
  const inv = byNo.get(no) || {};
  const c = checks.find((x) => x.file === u.file);
  const rc = reByFile.get(u.file);
  return {
    序号: i + 1,
    姓名: u.person || '',
    发票号: no,
    票种: kindOf(inv.内容),
    票面金额: Number(inv.金额 || 0),
    上传: u.verdict || '',
    最终核对: (rc || c) ? ((rc || c).ok ? '通过' : '异常') : '未核对',
    首轮核对: c ? (c.ok ? '通过' : '异常') : '—',
    重核: rc ? (rc.ok ? '通过' : '异常') : (c?.ok ? '—' : '未重核'),
    展示类告警: [...new Set([...((rc || c)?.detail || []).filter((d) => d.结果 === '!').map((d) => d.字段), ...(rc?.warns || [])])].join('、'),
  };
});

const cols = ['序号', '姓名', '发票号', '票种', '票面金额', '上传', '最终核对', '首轮核对', '重核', '展示类告警'];
const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
writeFileSync(join(OUT, '本地核对名单.csv'),
  '\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n');

const agg = new Map();
for (const r of rows) {
  const a = agg.get(r.姓名) || { n: 0, sum: 0 };
  a.n++; a.sum += r.票面金额; agg.set(r.姓名, a);
}
const firstOk = rows.filter((r) => r.首轮核对 === '通过').length;
const reOk = rows.filter((r) => r.重核 === '通过').length;
const reTotal = recheck ? rows.filter((r) => r.重核 === '通过' || r.重核 === '异常').length : 0;
const total = rows.reduce((s, r) => s + r.票面金额, 0);

const md = [];
md.push(`# 本地核对名单${meta.title ? ' · ' + meta.title : ''}`, '');
md.push(`- 生成：${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}`);
md.push(`- 发票：${rows.length} 张，票面合计 ¥${fmt(total)}；上传判定：${rows.filter((r) => r.上传 === 'accepted').length} accepted / ${rows.length}`);
md.push(`- 最终核对通过 ${rows.filter(r=>r.最终核对==="通过").length} / ${rows.length}`);
md.push(`- 首轮核对：通过 ${firstOk} / ${rows.length}${recheck ? `；重核：通过 ${reOk} / ${reTotal}` : ''}`, '');
md.push('## 逐票明细', '', '| # | 姓名 | 发票号 | 票种 | 票面金额 | 上传 | 最终核对 | 首轮 | 重核 | 展示类告警 |', '|---:|---|---|---|---:|---|---|---|---|---|');
for (const r of rows) md.push(`| ${r.序号} | ${r.姓名} | ${r.发票号} | ${r.票种} | ${fmt(r.票面金额)} | ${r.上传} | ${r.最终核对} | ${r.首轮核对} | ${r.重核} | ${r.展示类告警 || '—'} |`);
md.push('', '## 按人汇总', '', '| 姓名 | 张数 | 票面金额 |', '|---|---:|---:|');
for (const [name, a] of agg) md.push(`| ${name} | ${a.n} | ${fmt(a.sum)} |`);
md.push('', '## 说明', '',
  '- 「首轮核对」是上传后立即做的比对；「重核」是 pipeline 末尾对首轮异常自动重读（只读）的结果。',
  '- 「展示类告警」是姓名/舱位/开票方等展示层差异，按 SKILL 只提示、不拦。',
  '- 上传判定只认系统原文：accepted / occupied / rejected / parse-failed / timeout。', '');
writeFileSync(join(OUT, '本地核对名单.md'), md.join('\n'));

console.log(`✓ ${join(OUT, '本地核对名单.md')}`);
console.log(`✓ ${join(OUT, '本地核对名单.csv')}`);
console.log(`  ${rows.length} 张 · 首轮 ${firstOk}/${rows.length}${recheck ? ` · 重核 ${reOk}/${reTotal}` : ''}`);
