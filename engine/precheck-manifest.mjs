#!/usr/bin/env node
// 从 <out>/投送清单.csv → 发票清单.txt → precheck.mjs → precheck.json → 打印拦截
// 缺材料提示（住宿缺水单 / 机票缺订单·行程单 / 保险缺保单 / 低置信材料）
// 严格门：blocked>0 或 硬缺材料 → precheck-gate.json {canUpload:false} → 调用方在上传前停（STRICT=0 可继续）
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(process.argv[2] || process.env.WSBX_STATE_DIR || process.cwd());
const csv = resolve(OUT, '投送清单.csv');
if (!existsSync(csv)) { console.error('缺 投送清单.csv，跳过 precheck'); process.exit(0); }

function parseCsv(text) {
  const out = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).slice(1)) {
    let cols = [], cur = '', inq = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { if (inq && line[i + 1] === '"') { cur += '"'; i++; } else inq = !inq; }
      else if (ch === ',' && !inq) { cols.push(cur); cur = ''; }
      else cur += ch;
    }
    cols.push(cur);
    if (cols.length >= 4) out.push({ file: cols[0], no: cols[1], owner: cols[2], cat: cols[3], conf: cols[4] || '' });
  }
  return out;
}
const recs = parseCsv(readFileSync(csv, 'utf8'));
const files = recs.filter(r => r.cat === '发票源文件' && r.no).map(r => resolve(OUT, r.file));
writeFileSync(resolve(OUT, '发票清单.txt'), files.join('\n') + '\n');

const r = spawnSync(process.execPath, [resolve(here, 'precheck.mjs'), resolve(OUT, '发票清单.txt'), '--out', resolve(OUT, 'precheck.json')], { stdio: 'inherit' });

let blockedCount = 0;
try {
  const pre = JSON.parse(readFileSync(resolve(OUT, 'precheck.json'), 'utf8'));
  const blocked = pre.filter((x) => x.verdict !== 'upload');
  blockedCount = blocked.length;
  if (blocked.length) {
    console.log(`⚠️ precheck 拦截 ${blocked.length} 张（不会上传）：`);
    for (const b of blocked) console.log(`   ✗ ${String(b.file).split('/').pop()} → ${b.verdict}：${(b.issues || []).join('；')}`);
  } else console.log('✓ precheck：全部可上传');
} catch (e) { console.warn('precheck 结果读取失败: ' + e.message); }

let hardMissing = [];
try {
  const dict = JSON.parse(readFileSync(resolve(OUT, 'invoices.json'), 'utf8'));
  const contentOf = new Map(dict.map(x => [String(x.发票号 || ''), String(x.发票内容 || x.内容 || '')]));
  const invRows = recs.filter(r => r.cat === '发票源文件' && r.no);
  const mats = recs.filter(r => r.cat !== '发票源文件');
  const hints = [];
  const dirOf = (p) => p.slice(0, p.lastIndexOf('/'));
  const waterBill = mats.some(m => /水单|结账|账单/.test(m.file));   // 集体水单可覆盖整批住宿票
  for (const row of invRows) {
    const content = contentOf.get(row.no) || '';
    if (/住宿/.test(content)) {
      if (!(mats.some(m => m.no === row.no) || waterBill)) hints.push(`${row.owner || '?'} 住宿发票 ${row.no.slice(-6)} 缺【住宿费水单】`);
    } else if (/机票|航空|代订机票/.test(content)) {
      const sameDir = mats.filter(m => dirOf(m.file) === dirOf(row.file));
      const ok = mats.some(m => m.no === row.no) || sameDir.some(m => /截图|订单|支付|行程/.test(m.file));
      if (!ok) hints.push(`${row.owner || '?'} 机票 ${row.no.slice(-6)} 缺【购买订单截图 / 行程明细截图】`);
    } else if (/保险/.test(content)) {
      if (!mats.some(m => m.no === row.no)) hints.push(`${row.owner || '?'} 保险发票 ${row.no.slice(-6)} 缺【保单】`);
    }
  }
  const low = mats.filter(m => m.conf === '低' || m.conf === '无' || !m.conf);
  const softHint = low.length ? `低置信/未匹配材料 ${low.length} 条（待人工确认）：${low.slice(0, 8).map(m => m.file.split('/').pop().slice(0, 30)).join('；')}` : '';
  hardMissing = hints;
  if (hints.length || softHint) {
    console.log(`\n⚠️ 缺材料提示：${hints.length + (softHint ? 1 : 0)} 条`);
    for (const h of hints) console.log('   · ' + h);
    if (softHint) console.log('   · ' + softHint + '　← 仅提示，不拦');
  } else console.log('\n✓ 缺材料检查：未发现');
} catch (e) { console.warn('缺材料检查失败: ' + e.message); }

const gate = { canUpload: blockedCount === 0 && hardMissing.length === 0, blocked: blockedCount, hardMissing };
writeFileSync(resolve(OUT, 'precheck-gate.json'), JSON.stringify(gate, null, 2));
if (!gate.canUpload) console.log(`\n⛔ precheck-gate: 有 ${blockedCount} 张不可传 + ${hardMissing.length} 条硬缺材料 → 严格模式整批先不传（补齐后重跑；STRICT=0 可继续）`);
else console.log('\n✓ precheck-gate: 可以上传');

process.exit(r.status || 0);
