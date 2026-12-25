#!/usr/bin/env node
// 上传前预检：税号/抬头、页数、是否多张发票、是否已是"汇总"，输出可直接喂给 upload-batch
// 用法：node bin/precheck.mjs <文件或清单.txt> [--out precheck.json]
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { tool as execFileSync } from '../bridge.mjs';
import { parseInvoicePdf, validateInvoiceHead } from './lib/invoice-pdf.mjs';

const src = process.argv[2];
if (!src) { console.error('用法: node bin/precheck.mjs <文件|清单.txt> [--out precheck.json]'); process.exit(1); }
const outIdx = process.argv.indexOf('--out');
const outFile = resolve(outIdx >= 0 ? process.argv[outIdx + 1] : 'precheck.json');

const files = existsSync(src) && statSync(src).isDirectory()
  ? []
  : (src.endsWith('.txt')
      ? readFileSync(src, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean)
      : [src]);

const pdfPages = (f) => {
  try {
    const out = execFileSync('pdfinfo', [f], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] });
    return Number((out.match(/^Pages:\s+(\d+)/m) || [])[1] || 1);
  } catch { return null; }
};

const results = [];
for (const f of files) {
  const abs = resolve(f);
  if (!existsSync(abs)) { results.push({ file: abs, ok: false, verdict: 'missing', issues: ['文件不存在'] }); continue; }
  const pdf = parseInvoicePdf(abs);
  const head = validateInvoiceHead(pdf);
  const pages = pdfPages(abs);
  // 一张 PDF 里出现多个"发票号码"→ 多半是汇总/多张票，系统解析不了
  const invCount = (pdf.raw.match(/(?<!原)发票号码\s*[:：]/g) || []).length;   // "原发票号码"(红冲／重开)不算另一个号
  const issues = [...head.issues];
  let verdict = 'upload';
  if (!head.ok) verdict = 'skip-invalid';
  if (!pages || !pdf.raw.replace(/\s/g,'').includes('清华大学') || !Number(pdf.total||pdf.amount)) { verdict='skip-invalid'; issues.push('页数、抬头或金额需核实'); }
  if (pages && pages > 1) { verdict = 'skip-multi'; issues.push(`PDF 有 ${pages} 页，多半是多张票/汇总，需拆成单页后再传`); }
  if (invCount > 1) { verdict = 'skip-multi'; issues.push(`文本中检出 ${invCount} 个发票号码，属汇总文件`); }
  results.push({
    file: abs, invoiceNo: pdf.invoiceNo || '', kind: pdf.kind, pages, invCount,
    amount: pdf.total || pdf.amount || '', buyerTaxId: pdf.buyerTaxId || null,
    ok: verdict === 'upload', verdict, issues,
  });
}

writeFileSync(outFile, JSON.stringify(results, null, 2));
const by = results.reduce((m, r) => { m[r.verdict] = (m[r.verdict] || 0) + 1; return m; }, {});
console.log(`预检 ${results.length} 个文件 → ${outFile}`);
console.log('结果:', JSON.stringify(by));
for (const r of results.filter((x) => x.verdict !== 'upload')) {
  console.log(`  ✗ ${r.file.split('/').pop()} → ${r.verdict}：${r.issues.join('；')}`);
}
