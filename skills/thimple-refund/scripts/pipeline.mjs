#!/usr/bin/env node
// 按人的流水线：识别 → 按人归类 → 每人一次性上传 → 同会话核对 → 就地修补
// 用法：node pipeline.mjs <材料目录> [--days 3 --teachers 1 --students 2] [--sample N] [--dry-run]
import { chromium } from 'playwright';
import { resolve, basename } from 'node:path';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { loadEnv, loginAndGotoWallet, uploadAttachments } from './lib/upload.mjs';
import { buildManifest } from './lib/organize.mjs';
import { snapshot } from './lib/snapshot.mjs';
import { verifyInPage, closeDrawer, fillSuggestions } from './lib/verify.mjs';
import { uploadOne } from './lib/uploadOne.mjs';
import { STATE_DIR } from './lib/paths.mjs';
import { parseInvoicePdf } from './lib/invoice-pdf.mjs';
import { loadRoster, rosterFromInvoices, rosterFromDirs, rosterFromFileNames, materialTextEvidence } from './lib/roster.mjs';

import {extractCached} from './lib/cache.mjs';
import { travelers, overview } from './lib/local-travelers.mjs';
loadEnv();
const args = process.argv.slice(2);
const M = args[0];
if (!M) { console.error('用法: node pipeline.mjs <材料目录> [--sample N] [--dry-run]'); process.exit(1); }
const opt = (name, def) => (args.includes(name) ? args[args.indexOf(name) + 1] : def);
const SAMPLE = Number(opt('--sample', 0)) || 0;
const ROSTER_FILE = opt('--roster', '');
let rosterNames = [];
if (ROSTER_FILE) {
  rosterNames = loadRoster(ROSTER_FILE).names; console.log(`名单：${ROSTER_FILE}（${rosterNames.length} 人）`);
  if (!rosterNames.length) console.warn('⚠️ 名单解析为空');
} else {
  // 无名单：从发票内容 + 带序号的目录名（1.成员乙）自动重建名单（不要依赖明细表）
  try {
    const dict = JSON.parse(readFileSync(resolve(STATE_DIR, 'invoices.json'), 'utf8'));
    const ev = new Map();
    const add = (arr, src) => { for (const n of arr) { if (!ev.has(n)) ev.set(n, new Set()); ev.get(n).add(src); } };
    add(rosterFromInvoices(dict).names, '发票内容'); add(rosterFromDirs(M), '目录名'); add(rosterFromFileNames(M), '文件名');
    const mt = materialTextEvidence(M);   // 水单/说明正文 OCR = 弱证据：只确认，不新增
    const toks = new Set(mt.blob.split(/[\s|｜,，、;；:：\n]+/).filter(x => /^[\u4e00-\u9fa5]{2,4}$/.test(x)));
    for (const n of [...ev.keys()]) {
      if (mt.blob.includes(n)) ev.get(n).add('材料文本');
      else if ([...toks].some(t => t.length === n.length && [...t].filter((c, i) => c !== n[i]).length <= 1)) ev.get(n).add('材料文本~');
    }
    rosterNames = [...ev.keys()];
    console.log(`未给 --roster：多证据重建名单 ${rosterNames.length} 人（${[...ev.values()].filter(s=>s.size>=2).length} 人≥2路证据）`);
    console.log('  ' + rosterNames.map(n => `${n}[${[...ev.get(n)].join('+')}]`).join(' '));
  } catch (e) { console.warn('无 --roster 且重建名单失败：' + e.message); }
}
const AUTO_FILL = (process.env.AUTO_FILL ?? '1') !== '0';   // 核对发现空字段就地补录
const DRY = args.includes('--dry-run');
const OUT = resolve(STATE_DIR);
mkdirSync(OUT, { recursive: true });
if (!existsSync(resolve(OUT, 'invoices.json'))) {
  // 空状态起跑没有票夹快照：先放空字典。上传后 snapshot 会写真实快照（含备注），
  // 随后的「上传后重分类投送」就能匹配住宿材料。
  writeFileSync(resolve(OUT, 'invoices.json'), '[]');
  console.log('  · 尚无票夹快照 invoices.json → 先用空字典（上传后 snapshot 补齐）');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 阶段 1：识别 + 按人归类（纯本地） ─────────────────────────────
console.log('════════ 1. 识别与归类（本地）════════');
const manifestCsv = resolve(OUT, '投送清单.csv');
const info = buildManifest({ materialsDir: M, invoicesFile: resolve(OUT, 'invoices.json'), outFile: manifestCsv, rosterNames });
const rows = info.results || [];
// 只有带票号的发票源文件才能上传；无票号的多页汇总/误判件（precheck skip-multi）不进上传计划
let invoices = rows.filter((r) => r.category === '发票源文件' && r.invoice && r.invoice['发票号']);
// 若已有 precheck.json：verdict != upload 的（税号错/多页汇总…）不进入上传
try {
  const pre = JSON.parse(readFileSync(resolve(OUT, 'precheck.json'), 'utf8'));
  const bad = new Set(pre.filter(x => x.verdict && x.verdict !== 'upload').map(x => resolve(x.file)));
  const blocked = invoices.filter(r => bad.has(resolve(r.file)));
  if (blocked.length) console.log(`  · precheck 拦截 ${blocked.length} 张（不传）：${blocked.map(r => basename(r.file)).join('、')}`);
  invoices = invoices.filter(r => !bad.has(resolve(r.file)));
} catch { /* 没 precheck.json 就按原样 */ }
const invoicesSkipped = rows.filter((r) => r.category === '发票源文件' && !(r.invoice && r.invoice['发票号']));
if (invoicesSkipped.length) {
  console.log(`  · 跳过无票号的发票源文件 ${invoicesSkipped.length} 张（多为多页/汇总，先 precheck）：${invoicesSkipped.map((r) => basename(r.file)).join('、')}`);
}
const materials = rows.filter((r) => r.category !== '发票源文件' && r.invoice);
// 发票的归属与金额以 PDF 为准（CSV 里这两项缺失）
const invMeta = new Map();
const localRows = [];
const pdfs = new Map();
function readLocalPdf(file) {
  const key = resolve(file);
  if (!pdfs.has(key)) pdfs.set(key,parseInvoicePdf(key));
  return pdfs.get(key);
}
for (const r of invoices) {
  try {
    const pdf = readLocalPdf(r.file);
    const head = String(pdf.guest || pdf.name || '').trim();
    const prefix = String(String(pdf.raw || '').match(/^\s*([\u4e00-\u9fa5]{2,4})-/) || [])[1] || '';
    const person = head || prefix || r.person || '团队票';
    localRows.push({file:r.file,raw:pdf.raw,kind:pdf.kind,name:pdf.name || r.owner || r.person || prefix});
    invMeta.set(String(r.invoice?.发票号 || ''), {
      person,
      amount: Number(String(pdf.total || pdf.amount || 0).replace(/[^\d.]/g, '')) || 0,
    });
   } catch { localRows.push({file:r.file,unparsed:true}); }
}

const local = travelers(localRows, rosterNames, !!ROSTER_FILE && rosterNames.length>0);
if (DRY) {
  const evidence = rows.map(r=>{
    try {
      const {text,level}=extractCached(resolve(r.file));
      return {text,weak:level!=='L1'};
    } catch { return {}; }
  });
  const current = rows.filter(r=>r.category==='发票源文件').map(r=>{
    try {
      const pdf=readLocalPdf(r.file);
      evidence.push({guest:pdf.guest});
      return {file:r.file,kind:pdf.kind,raw:pdf.raw,name:pdf.name};
    } catch {return {file:r.file,unparsed:true};}
  });
  const names = ROSTER_FILE ? rosterNames : [];
  const summary = overview(travelers(current,names,!!ROSTER_FILE),names,evidence);
  const trains=[...pdfs.values()].filter(x=>x.kind==='train'&&x.name&&x.date&&x.from&&x.to)
    .sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  if(trains.length) summary.铁路摘要=summary.总体人员.map(n=>{
    const legs=trains.filter(t=>t.name===n).map(t=>[t.date,t.time,t.from+'→'+t.to,t.train,t.seat,t.amount?t.amount+'元':'金额待核'].filter(Boolean).join(' '));
    return legs.length?n+'｜'+legs.join('；'):'';
  }).filter(Boolean).join('\n');
  writeFileSync(resolve(OUT,'人员总览.json'),JSON.stringify(summary,null,2));
  console.log(summary.对话摘要);
}
writeFileSync(resolve(OUT,'行程人.json'),JSON.stringify(local,null,2));
console.log('本地行程人（'+local.人数+'人）：'+(local.行程人.join('、') || '未识别'),local);
const groups = new Map();
const personOf = (r) => {
  const no = String(r.invoice?.发票号 || '');
  return r.owner || invMeta.get(no)?.person || r.person || '团队票';
};
const addTo = (person, item) => {
  const key = person || '团队票';
  const g = groups.get(key) || { invoices: [], materials: [] };
  if (item.category === '发票源文件') g.invoices.push(item); else g.materials.push(item);
  groups.set(key, g);
};
for (const r of invoices) addTo(personOf(r), r);
for (const r of materials) addTo(personOf(r), r);
console.log(`  发票 ${invoices.length} 张，佐证材料 ${materials.length} 份，涉及 ${groups.size} 人/组`);
for (const [name, g] of groups) {
  const sum = g.invoices.reduce((s, r) => s + (invMeta.get(String(r.invoice?.发票号 || ''))?.amount || 0), 0);
  console.log(`  ${String(name).padEnd(6)} 发票 ${String(g.invoices.length).padStart(2)} 张 ¥${sum.toFixed(2).padStart(9)}  材料 ${g.materials.length} 份`);
}

// ── 阶段 2：一个会话内，按人上传 → 投送 → 核对 → 修补 ────────────
if (DRY) {
  console.log('\n════════ 2. 计划（dry-run，不打开浏览器）════════');
  for (const [person, g] of groups) {
    console.log(`  ${person}：上传 ${g.invoices.length} 张，投送 ${g.materials.length} 份`);
  }
  process.exit(0);
}

console.log('\n════════ 2. 逐人上传与核对（同一会话）════════');
const browser = await chromium.launch({ channel: 'chrome', headless: false });
const page = await (await browser.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
const report = [];
try {
  await loginAndGotoWallet(page);

  // 页面结构自检：定位失效时在上传前终止，避免误操作（PROBE=0 可跳过）
  if (process.env.PROBE !== '0') {
    console.log('\n── 页面结构自检（selectors.json）');
    const { probePage } = await import('./probe.mjs');
    const probeRes = await probePage(page);
    if (probeRes.failedRequired.length) {
      console.log(`  ✗ 自检未通过：${probeRes.failedRequired.join('、')} 定位失效`);
      console.log('  页面可能已改版：运行 node probe.mjs 看明细，把 输出/probe-report.json 与页面快照交给 agent 适配 selectors.json 后重试（PROBE=0 跳过自检）');
      throw new Error('页面自检未通过，已在上传前停止');
    }
  }

  const snap1 = await snapshot(page, { quiet: true });
  const inWallet = new Set(snap1.invoices.map((i) => String(i.发票号).replace(/\s/g, '')));

  for (const [person, g] of groups) {
    const fresh = g.invoices.filter((r) => r.invoice?.发票号 && !inWallet.has(String(r.invoice.发票号)));
    console.log(`\n── ${person}｜待传 ${fresh.length} 张，材料 ${g.materials.length} 份`);
    if (DRY) { console.log('    （dry-run，跳过实际动作）'); continue; }

    for (const r of fresh) {
      const res = await uploadOne(page, resolve(r.file), { invoiceNo: r.invoice?.发票号 });
      console.log(`   ${res.verdict === 'accepted' ? '✓' : '✗'} ${basename(r.file)} → ${res.verdict}${res.reason ? `（${res.reason}）` : ''}${res.occupiedBy ? ` 单据 ${res.occupiedBy}` : ''}`);
      report.push({ 阶段: '上传', person, invoiceNo: r.invoice?.发票号 || '', file: r.file, ...res });
      if (res.verdict === 'accepted') inWallet.add(String(r.invoice.发票号).replace(/\s/g, ''));
    }

    // 该人的材料：按匹配到的发票挂附件
    for (const r of g.materials) {
      if (r.confidence === '低') { console.log(`   · 跳过低置信材料 ${basename(r.file)}`); continue; }
      try {
        await uploadAttachments(page, String(r.invoice.发票号), r.category, [resolve(r.file)]);
        console.log(`   ✓ 材料 ${basename(r.file)} → ${r.invoice.发票号}（${r.category}）`);
        report.push({ 阶段: '投送', person, file: r.file, invoiceNo: r.invoice.发票号, category: r.category, ok: true });
      } catch (err) {
        console.log(`   ✗ 材料 ${basename(r.file)} 投送失败：${err.message.slice(0, 60)}`);
        report.push({ 阶段: '投送', person, file: r.file, ok: false, error: err.message });
      }
    }

    // 同会话核对（抽查或全查）
    let checkList = g.invoices.filter((r) => r.invoice?.发票号);
    if (SAMPLE > 0 && checkList.length > SAMPLE) {
      const stride = Math.ceil(checkList.length / SAMPLE);
      checkList = checkList.filter((_, i) => i % stride === 0).slice(0, SAMPLE);
      console.log(`   · 抽查 ${checkList.length}/${g.invoices.length} 张`);
    }
    for (const r of checkList) {
      try {
        const v = await verifyInPage(page, resolve(r.file));
        const marks = (v.detail || []).filter((d) => d.结果 !== '✓').map((d) => `${d.字段}${d.结果}`);
        console.log(`   ${v.ok ? '✓' : '✗'} 核对 ${basename(r.file)}${marks.length ? `　${marks.join('、')}` : '　关键字段一致'}${v.suggests?.length ? `　待补 ${v.suggests.length} 项` : ''}`);
        // 修补：核对发现的空字段就地补录（铁路票系统不接受保存，跳过）
        if (AUTO_FILL && v.suggests?.length && v.pdf?.kind !== 'train') {
          const { filled, saved } = await fillSuggestions(page, v.suggests);
          if (filled.length) {
            console.log(`   ✎ 补录 ${filled.length} 项：${filled.join('、')}${saved ? '' : '　⚠ 未找到保存按钮，未提交'}`);
            report.push({ 阶段: '补录', person, file: r.file, filled, saved });
          }
        }
        report.push({ 阶段: '核对', person, file: r.file, ok: v.ok, detail: v.detail, suggests: v.suggests });
        await closeDrawer(page);
      } catch (err) {
        console.log(`   ✗ 核对 ${basename(r.file)} 异常：${err.message.slice(0, 60)}`);
        report.push({ 阶段: '核对', person, file: r.file, ok: false, error: err.message });
      }
    }
  }

  // ── 2.5 自动重核（只读）：首轮核对异常多为刚上传后系统行程字段尚未回填，
  //    或目标行不在当前页（verify/readDrawer 已按票号翻页）。关抽屉 → 刷新 → 重读，
  //    最多两轮；结果写 recheck-report.json（不是把首轮改写成通过）。
  const badChecks = report.filter((r) => r.阶段 === '核对' && !r.ok);
  if (!badChecks.length) writeFileSync(resolve(OUT,'recheck-report.json'),'[]');
  if (badChecks.length) {
    console.log(`\n── 自动重核 ${badChecks.length} 张（只读，不写回）`);
    await closeDrawer(page).catch(() => {});
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const recheck = [];
    for (const rec of badChecks) {
      let v = null;
      for (let attempt = 1; attempt <= 2 && !(v && v.ok); attempt++) {
        try { v = await verifyInPage(page, rec.file); }
        catch (e) { v = null; console.log(`   ✗ 重核 ${basename(rec.file)} 异常：${e.message.slice(0, 60)}`); }
        await closeDrawer(page).catch(() => {});
        if (v && v.ok) break;
        await page.waitForTimeout(attempt === 1 ? 1200 : 2500);
      }
      const marks = (v?.detail || []).filter((d) => d.结果 !== '✓').map((d) => `${d.字段}${d.结果}`);
      console.log(`   ${v?.ok ? '✓' : '✗'} 重核 ${basename(rec.file)}${v?.ok ? '' : marks.length ? `　${marks.join('、')}` : '　未通过'}`);
      recheck.push({ person: rec.person, file: rec.file, invoiceNo: v?.invoiceNo || '', ok: !!v?.ok,
        detail: v?.detail || [], suggests: v?.suggests || [], warns: v?.warns || [] });
    }
    writeFileSync(resolve(OUT, 'recheck-report.json'), JSON.stringify(recheck, null, 2));
    console.log(`  重核 ${recheck.filter((r) => r.ok).length} / ${recheck.length} 通过 → recheck-report.json`);
  }

  console.log('\n════════ 3. 收尾盘点 ════════');
  let snap2 = await snapshot(page);

  // ── 3.1 上传后重分类投送 ──────────────────────────────────────────
  // 上传前 buildManifest 用的 invoices.json 是旧票夹字典（不含刚传的票，也没有「备注」）：
  // 住宿票的票面内容只有「*生产生活服务*住宿费」，姓名住在备注的 入住人/房间号 里。
  // snapshot 之后有了新票+备注，rebuild 一遍才能把水单/住宿说明匹配到正确发票。
  try {
    const info2 = buildManifest({ materialsDir: M, invoicesFile: resolve(OUT, 'invoices.json'), outFile: manifestCsv, rosterNames });
    const mats2 = (info2.results || []).filter((r) => r.category !== '发票源文件' && r.invoice
      && (r.confidence === '高' || r.confidence === '中'));
    const sentKeys = new Set(report.filter((r) => r.阶段 === '投送' && r.ok).map((r) => `${r.invoiceNo}||${r.file}`));
    let n2 = 0;
    for (const r of mats2) {
      const key = `${r.invoice.发票号}||${r.file}`;
      if (sentKeys.has(key)) continue;
      try {
        await uploadAttachments(page, String(r.invoice.发票号), r.category, [resolve(r.file)]);
        console.log(`   ✓ [上传后重分类] ${basename(r.file)} → ${r.invoice.发票号}（${r.category}）`);
        report.push({ 阶段: '投送', person: r.owner || '', file: r.file, invoiceNo: r.invoice.发票号, category: r.category, ok: true });
        n2++;
      } catch (err) {
        console.log(`   ✗ [上传后重分类] ${basename(r.file)} 投送失败：${err.message.slice(0, 60)}`);
        report.push({ 阶段: '投送', person: r.owner || '', file: r.file, invoiceNo: r.invoice.发票号, category: r.category, ok: false, error: err.message });
      }
    }
    if (n2) snap2 = await snapshot(page, { quiet: true });
    console.log(`   · 上传后重分类投送 ${n2} 份（高/中置信）`);
  } catch (e2) {
    console.log(`   · 上传后重分类跳过：${e2.message.slice(0, 80)}`);
  }

  writeFileSync(resolve(OUT, 'pipeline-report.json'), JSON.stringify(report, null, 2));
  console.log(`  票夹 ${snap1.invoices.length} → ${snap2.invoices.length} 张`);
} finally {
  await browser.close();
}

console.log('\n════════ 汇总 ════════');
const up = report.filter((r) => r.阶段 === '上传');
const ok = up.filter((r) => r.verdict === 'accepted').length;
const occ = up.filter((r) => r.verdict === 'occupied').length;
const mat = report.filter((r) => r.阶段 === '投送');
const chk = report.filter((r) => r.阶段 === '核对');
console.log(`  上传：成功 ${ok}，被占用 ${occ}，其他 ${up.length - ok - occ}`);
console.log(`  投送：成功 ${mat.filter((r) => r.ok).length}，失败 ${mat.filter((r) => !r.ok).length}`);
console.log(`  核对：通过 ${chk.filter((r) => r.ok).length}，异常 ${chk.filter((r) => !r.ok).length}`);
console.log(`  明细：${resolve(OUT, 'pipeline-report.json')}`);
