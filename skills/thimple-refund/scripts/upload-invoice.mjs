// 上传发票源文件 → 等弹窗内该行"验真"结束 → 读结果 → 点确定（成功）或关闭（失败）
// 全程单窗口，不刷新页面；失败原因以系统原文为准。
// 用法：node upload-invoice.mjs <PDF/OFD> [--headless] [--strict]
import { chromium } from 'playwright';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve, basename } from 'node:path';
import { loadEnv, loginAndGotoWallet, listInvoices } from './lib/upload.mjs';
import { parseInvoicePdf, validateInvoiceHead, TSINGHUA } from './lib/invoice-pdf.mjs';

loadEnv();
const file = process.argv[2];
if (!file || !existsSync(file)) { console.error('用法: node upload-invoice.mjs <PDF/OFD> [--headless] [--strict]'); process.exit(1); }
const headed = !process.argv.includes('--headless');
const strict = process.argv.includes('--strict');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FAIL = /验真失败|校验不通过|识别失败|上传失败|纳税人识别号有误|请换开发票|抬头有误|重复|已存在/;
const BUSY = /验真中|识别中|上传中|请稍等|处理中|还未上传识别完成|校验中/;
const PASS = /验真成功|校验通过|识别成功|已获取源文件/;

let pdf;
try {
  pdf = parseInvoicePdf(resolve(file));
} catch (err) {
  console.error(`\n✗ ${err.message}`);
  console.error('  装好缺失工具后重跑本命令即可；不确定装哪个就运行 node setup.mjs 看清单。');
  process.exit(1);
}
console.log('票面信息:', JSON.stringify({
  票种: pdf.kind, 发票号: pdf.invoiceNo, 抬头: pdf.buyer,
  购买方税号: pdf.buyerTaxId || '(缺失)', 销售方: pdf.seller || '', 金额: pdf.total || pdf.amount || '',
}, null, 1));

const head = validateInvoiceHead(pdf);
if (!head.ok) {
  console.log('\n⚠ 本地预检发现问题：');
  for (const i of head.issues) console.log('  -', i);
  if (strict) { console.error('--strict 已启用，中止'); process.exit(3); }
  console.log('（继续提交，最终以系统验真为准）');
} else console.log('✓ 本地预检通过');

const result = { file: basename(file), invoiceNo: pdf.invoiceNo, kind: pdf.kind, verdict: 'unknown', reason: '', timeline: [], waitedSeconds: 0 };
const b = await chromium.launch({ channel: 'chrome', headless: !headed });
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
try {
  await loginAndGotoWallet(p);
  const before = await listInvoices(p);
  console.log(`[1] 票夹现有 ${before.length} 张`);

  await p.getByText('点击开始').first().click();
  await sleep(2000);
  const dialog = p.locator('.el-dialog:visible').last();
  await dialog.locator('input[type=file]').last().setInputFiles(resolve(file));
  console.log('[2] 文件已投递，等待验真结束（此间不要点确定）…');

  // 3. 等该行验真终态
  const t0 = Date.now();
  let verdict = null;
  let reason = '';
  let lastText = '';
  for (let i = 0; i < 180; i++) {
    await sleep(1000);
    const text = (await dialog.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    result.waitedSeconds = Number(elapsed);
    if (text !== lastText) {
      lastText = text;
      result.timeline.push({ t: Number(elapsed), text });
      const row = text.includes('本次已选票据') ? text.slice(text.indexOf('本次已选票据')) : text;
      console.log(`[3] T+${elapsed}s ${row.slice(0, 140)}`);
    }
    if (FAIL.test(text)) {
      verdict = 'rejected';
      // 括号里的原因是系统最精确的说明，优先取
      const paren = text.match(/验真失败[（(]([^）)]{2,60})[）)]/);
      const after = text.match(/票据\s*[【(]?\s*\d{10,25}\s*[】)]?\s*([^。！]{2,60}?)(?:请换开|！|。|$)/);
      reason = (paren?.[1] || after?.[1] || '').trim();
      if (/请换开/.test(text) && !/请换开/.test(reason)) reason += '，请换开发票';
      if (!reason) reason = text.match(FAIL)?.[0] ?? '验真未通过';
      break;
    }
    if (PASS.test(text) && !BUSY.test(text)) { verdict = 'accepted'; break; }
  }

  if (!verdict) { verdict = 'timeout'; console.log(`[3] T+${result.waitedSeconds}s 仍未出现终态`); }
  result.verdict = verdict;
  result.reason = reason;
  await p.screenshot({ path: 'invoice-upload-result.png', fullPage: true });

  // 4. 成功才点确定；失败点关闭，避免把废票塞进票夹
  if (verdict === 'accepted') {
    await dialog.getByText('确定', { exact: true }).last().click();
    console.log('[4] 已点确定');
    await sleep(3000);
    const rows = await listInvoices(p);
    const hit = rows.find((r) => r['发票号'].replace(/\s/g, '') === (pdf.invoiceNo || ''));
    result.inWallet = !!hit;
    console.log(`[5] 列表 ${rows.length} 张，${hit ? '已入库' : '未入库（稍后可在票夹确认）'}`);
  } else {
    await dialog.locator('button').filter({ hasText: /^关\s*闭$/ }).last().click().catch(() => {});
    console.log('[4] 已关闭弹窗（未提交）');
  }

  writeFileSync('upload-log.json', JSON.stringify(result, null, 2));
  console.log('[6] 结果写入 upload-log.json');

  if (verdict === 'rejected') {
    console.error(`\n✗ ${pdf.invoiceNo} 验真未通过：${reason}`);
    if (/查验次数/.test(reason)) {
      console.error('  处理：该票今日查验次数已用尽，明天再验；不要反复提交（会继续占用次数）');
      console.error('  若焦急可联系财务处 62782415 说明情况');
    } else if (/识别号|税号|抬头/.test(reason)) {
      console.error(`  处理：请对方换开，抬头「${TSINGHUA.name}」，纳税人识别号 ${TSINGHUA.taxId}`);
    } else {
      console.error('  处理：按系统提示处理；不确定时联系财务处 62782415');
    }
    process.exitCode = 4;
  } else if (verdict === 'timeout') {
    console.error('\n⚠ 超时未见结论，请稍后在票夹确认');
    process.exitCode = 5;
  } else {
    console.log('\n✓ 验真通过');
  }
} finally {
  if (headed) await sleep(1200);
  await b.close();
}
