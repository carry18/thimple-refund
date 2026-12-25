#!/usr/bin/env node
// 上传后状态：固定模板 → 上传后状态.md / 上传后状态.json
// 用法: node upload-status.mjs --out <输出目录>   （默认 WSBX_STATE_DIR）
// 输入: pipeline-report.json / recheck-report.json / 清单终核.json / invoices.json / invoices-team.json
//       + 可选的 批次信息.json（title/stage/next/gaps/note）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const arg = (name, def) => (args.includes(name) ? args[args.indexOf(name) + 1] : def);
const OUT = resolve(arg('--out', process.env.WSBX_STATE_DIR || process.cwd()));
const j = (name, def) => { const p = join(OUT, name); if (!existsSync(p)) return def; try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return def; } };
const fmt = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const report = j('pipeline-report.json', []) || [];
const recheck = j('recheck-report.json', null);
const check = j('清单终核.json', {}) || {};
const snap = j('invoices.json', null);
const team = j('invoices-team.json', []) || [];
const meta = j('批次信息.json', {}) || {};

const up = report.filter((r) => r.阶段 === '上传');
const mat = report.filter((r) => r.阶段 === '投送');
const vc = {};
for (const r of up) vc[r.verdict || 'unknown'] = (vc[r.verdict || 'unknown'] || 0) + 1;
const accepted = vc.accepted || 0, occupied = vc.occupied || 0;
const otherFail = up.length - accepted - occupied;
const sent = mat.filter((r) => r.ok === true).length;
const firstCheck = report.filter((r) => r.阶段 === '核对');
const firstOk = firstCheck.filter((r) => r.ok === true).length;
import { finalChecks } from './lib/final-check.mjs';
const finals=finalChecks(report,recheck);
const reOk=finals.filter(x=>x.retry?.ok).length;
const reTotal=finals.filter(x=>x.retry).length;
const passed=finals.filter(x=>x.result?.ok).length;
const missing=finals.filter(x=>!x.result).length;
const ready=finals.length>0 && passed===finals.length && !occupied && !otherFail && sent===mat.length;
const cc = {};
for (const r of mat) cc[r.category || '其他'] = (cc[r.category || '其他'] || 0) + 1;
const verdictTable = Object.entries(vc).map(([k, n]) => `| ${k === 'accepted' ? 'accepted（通过）' : k} | ${n} |`).join('\n') || '| — | 0 |';
const categoryTable = Object.entries(cc).map(([k, n]) => `| ${k} | ${n} |`).join('\n') || '| — | 0 |';
const warns = [...new Set(finals.flatMap(x=>(x.result?.detail||[]).filter(d=>d.结果==='!').map(d=>d.字段)))].join('、') || Object.entries(check.warnings || {}).map(([k, n]) => `${k} ${n}`).join(' · ') || '无';
const hotels = check.hotels || [];
const hotelSummary = hotels.length
  ? hotels.map((h) => `${h.city} ${h.count} 行 ¥${fmt(h.sum)}`).join('；') + `（共 ${hotels.reduce((s, h) => s + (h.count || 0), 0)} 行）`
  : '（无）';
const price=new Map();
for(const i of [...(snap||[]),...team]) price.set(String(i.发票号),i.金额);
const amounts=finals.map(x=>price.get(String(x.no)) ?? x.result?.detail?.find(d=>d.字段==='票面金额')?.PDF);
const amount=amounts.length ? (amounts.every(v=>v!=null && v!=='' && Number.isFinite(Number(v))) ? amounts.reduce((s,v)=>s+Number(v),0) : null) : check.total;
const gaps = Array.isArray(meta.gaps) && meta.gaps.length ? meta.gaps.map((x) => `- [ ] ${x}`).join('\n') : '- [ ] （无记录；请按提交前检查逐项核对）';

const data = {
  title: meta.title || '社会实践报销批次',
  generatedAt: new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }),
  outDir: OUT,
  invoiceCount: finals.length || team.length,
  invoiceAmount: amount==null ? "待核实" : fmt(amount),
  accepted, occupied, otherFail,
  acceptedStatus: up.length>0 && accepted === up.length ? '✅ 全部通过' : '⚠️ 有未通过',
  occupiedStatus: occupied ? '⚠️ 有被占用' : '✅',
  otherFailStatus: otherFail ? '⚠️' : '✅',
  materialCount: mat.length,
  sent,
  sentStatus: sent === mat.length && mat.length > 0 ? '✅ 全部投送' : '⚠️ 有失败',
  firstOk, firstTotal:firstCheck.length, verifyOk: passed, verifyTotal: finals.length, verifyBad: finals.length-passed-missing, unchecked:missing,
  verifyStatus: passed===finals.length && passed>0 ? '✅' : '⚠️',
  recheckOk: reOk, recheckTotal: reTotal,
  recheckStatus: !reTotal ? '无重核记录' : reOk === reTotal ? '✅ 通过' : '⚠️ 有异常',
  walletCount: snap ? snap.length : (Array.isArray(team) ? team.length : 0),
  verdictTable, categoryTable, warns, hotelSummary,
  note: meta.note || '',
  gaps,
  stage: meta.stage || (ready ? '票据核对通过，待继续填报' : '核对未完成或存在异常'),
  next: meta.next || (ready ? '继续填报、决算、暂存回读，停在最终提交前' : '核实缺项及异常后继续'),
};

const tpl = readFileSync(fileURLToPath(new URL('../resources/templates/upload-status-template.md', import.meta.url)), 'utf8');
const md = tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in data ? String(data[k]) : m));
writeFileSync(join(OUT, '上传后状态.md'), md);
writeFileSync(join(OUT, '上传后状态.json'), JSON.stringify(data, null, 2));
console.log(`✓ ${join(OUT, '上传后状态.md')}`);
console.log(`✓ ${join(OUT, '上传后状态.json')}`);
