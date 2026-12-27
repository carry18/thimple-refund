#!/usr/bin/env node
// 批量上传发票源文件：一次登录、一个浏览器会话，逐张送验真
// 用法：node bin/upload-batch.mjs <文件清单.txt|--from-json precheck.json> [--limit N]
// 清单：每行一个文件绝对路径
import { chromium } from 'playwright';
import { existsSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { resolve, basename } from 'node:path';
import {execute as execFileSync} from './lib/external.mjs';
import { loadEnv, loginAndGotoWallet, listInvoices, listAllInvoices, STATE_DIR } from './lib/upload.mjs';
import { snapshot } from './lib/snapshot.mjs';
import { verifyInPage, closeDrawer } from './lib/verify.mjs';
import { parseInvoicePdf, validateInvoiceHead } from './lib/invoice-pdf.mjs';

loadEnv();
const args = process.argv.slice(2);
const listFile = args.find((a) => !a.startsWith('--'));
const limitIdx = args.indexOf('--limit');
const limit = limitIdx >= 0 ? Number(args[limitIdx + 1]) : Infinity;
const waitIdx = args.indexOf('--wait');
const WAIT_MS = waitIdx >= 0 ? Number(args[waitIdx + 1]) : 30_000; // 单张最多等验真多久
const HEADED = args.includes('--headed'); // 有头模式，便于旁观
const STATE = resolve(STATE_DIR, 'upload-batch.json');   // 落在状态目录（默认=输出/），不污染工作目录

if (!listFile || !existsSync(listFile)) {
  console.error('用法: node bin/upload-batch.mjs <文件清单.txt> [--limit N] [--wait 毫秒]');
  process.exit(1);
}
const files = readFileSync(listFile, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, limit);
const LOG = resolve(process.cwd(), 'upload-batch.log');
writeFileSync(LOG, '');
const log = (line) => { console.log(line); appendFileSync(LOG, line + '\n'); };

// 系统拒绝的措辞（持续补充）：含"已被占用/已使用"这类——发票已被别的单据占用，重传也不会成功
const FAIL = /验真失败|校验不通过|识别失败|上传失败|纳税人识别号有误|请换开发票|抬头有误|重复|已存在|已被占用|已被使用|已使用|已被报销|已在其他|已上传过|已录入|占用|超过.*查验次数|文件解析失败|解析失败|无法解析|多张票据|只能上传一张/;
const BUSY = /验真中|识别中|上传中|请稍等|处理中|还未上传识别完成|校验中/;
const PASS = /上传成功|已获取源文件|验真成功|识别成功/;

const browser = await chromium.launch({ channel: 'chrome', headless: false /* 强制有头 */ });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const results = [];
try {
  const t0 = Date.now();
  await loginAndGotoWallet(page);
  // 断点续传：先取票夹现状，已在票夹里的直接跳过
  const inWallet = new Set((await listAllInvoices(page)).map((r) => String(r['发票号']).replace(/\s/g, '')));
  log(`登录完成（${((Date.now() - t0) / 1000).toFixed(1)}s），票夹现有 ${inWallet.size} 张，待处理 ${files.length} 个文件`);

  for (const [i, file] of files.entries()) {
    const name = basename(file);
    const started = Date.now();
    let verdict = 'unknown';
    let reason = '';
    let invoiceNo = '';
    let occupiedBy = '';
    try {
      const pdf = parseInvoicePdf(file);
      invoiceNo = pdf.invoiceNo || '';
      // 断点续传：这张票已在票夹 → 跳过（不重复上传、不浪费验真次数）
      if (invoiceNo && inWallet.has(invoiceNo)) {
        verdict = 'skipped-existing';
        log(`[${i + 1}/${files.length}] ${name} → 已在票夹（${invoiceNo}），跳过`);
        results.push({ file, invoiceNo, verdict, reason: '已在票夹' });
        writeFileSync(STATE, JSON.stringify(results, null, 2));
        continue;
      }
      // 多页/汇总预检：这类文件系统必然 error:文件解析失败，直接跳过不浪费一次上传
      let pages = null;
      try {
        const info = execFileSync('pdfinfo', [file], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] });
        pages = Number((info.match(/^Pages:\s+(\d+)/m) || [])[1] || 1);
      } catch { /* 非 PDF 或无 pdfinfo */ }
      const invCount = (pdf.raw.match(/发票号码/g) || []).length;
      if ((pages && pages > 1) || invCount > 1) {
        verdict = 'multi-invoice';
        reason = `PDF ${pages || '?'} 页、检出 ${invCount} 个发票号码，属汇总/多张票，需先拆成单页`;
        log(`[${i + 1}/${files.length}] ${name} → 预检跳过：${reason}`);
        results.push({ file, invoiceNo: pdf.invoiceNo || '', verdict, reason, pages, invCount });
        writeFileSync(STATE, JSON.stringify(results, null, 2));
        continue;
      }

      const head = validateInvoiceHead(pdf);
      if (!head.ok) {
        verdict = 'precheck-failed';
        reason = head.issues.join('；');
        log(`[${i + 1}/${files.length}] ${name} → 本地预检不过：${reason}`);
        results.push({ file, invoiceNo, verdict, reason });
        writeFileSync(STATE, JSON.stringify(results, null, 2));
        continue;
      }

      // 不重导航：Esc 清掉上一轮弹窗即可（提示按票号锚定，不怕残留文本）
      for (let k = 0; k < 2; k++) {
        if (!(await page.locator('.el-dialog:visible').count())) break;
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(400);
      }
      const opener = page.getByText('点击开始').first();
      await opener.waitFor({ state: 'visible', timeout: 15000 });
      await opener.click({ timeout: 8000 });
      await page.waitForTimeout(1200);
      const dialog = page.locator('.el-dialog:visible').last();
      await dialog.locator('input[type=file]').last().setInputFiles(file);

      // 等验真终态（单张限时，避免汇总类 PDF 卡满）
      const deadline = Date.now() + WAIT_MS;
      let lastText = '';
      while (Date.now() < deadline) {
        await page.waitForTimeout(1000);
        const dialogText = (await dialog.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        // 系统提示可能以 toast 形式出现在弹窗之外（"发票已被占用"等），必须一起抓
        const toastText = (await page.locator('.el-message:visible, .el-notification:visible').allInnerTexts().catch(() => []))
          .join(' ').replace(/\s+/g, ' ').trim();
        const text = `${dialogText} ${toastText}`;
        if (toastText && !lastText.includes(toastText)) {
          log(`    ↳ 系统提示：${toastText.slice(0, 120)}`);
        }
        if (text !== lastText) lastText = text;
        // 只认"包含当前票号"或"解析失败"的提示，避免弹窗里残留上一张的信息
        const mine = invoiceNo ? text.includes(invoiceNo) : true;
        if (FAIL.test(text) && (mine || /解析失败/.test(text))) {
          verdict = 'rejected';
          // 已被占用：票据【x】已录入在【账务系统】中，被单据【y】占用
          const occupied = text.match(/票据\s*[【(]?\s*(\d{10,25})\s*[】)]?\s*已录入在\s*【?([^】]*?)】?\s*中[，,]\s*被单据\s*【?([^】\s]*?)】?\s*占用/);
          if (occupied) {
            invoiceNo = occupied[1];
            verdict = 'occupied';
            reason = `已录入${occupied[2] || '账务系统'}，被单据 ${occupied[3]} 占用`;
            occupiedBy = occupied[3];
            break;
          }
          // 汇总 PDF / 损坏文件：error：文件解析失败
          const parseFail = text.match(/error\s*[:：]?\s*([^\s，。]{2,20}(?:失败|错误)[^\s，。]{0,10})/i);
          if (parseFail) {
            verdict = 'parse-failed';
            reason = parseFail[1];
            break;
          }
          const m = text.match(/验真失败[（(]([^）)]{2,60})[）)]/)
            || text.match(/票据\s*[【(]?\s*\d{10,25}\s*[】)]?\s*([^。！]{2,60}?)(?:请换开|！|。|$)/)
            || text.match(/(已被占用|已被使用|已使用|已被报销|已在其他[^，。]{0,10}|已上传过|已存在|重复)/);
          reason = (m?.[1] || m?.[0] || '').trim();
          break;
        }
        if (PASS.test(text) && !BUSY.test(text)) { verdict = 'accepted'; break; }
      }
      if (verdict === 'unknown') { verdict = 'timeout'; reason = '等待验真超时'; }

      // 关闭弹窗：优先 Esc（不受遮罩影响），不行再强制点关闭
      if (verdict === 'accepted') {
        await dialog.getByText('确定', { exact: true }).last().click({ force: true }).catch(() => {});
      }
      for (let k = 0; k < 3; k++) {
        if (!(await page.locator('.el-dialog:visible').count())) break;
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(400);
        if (await page.locator('.el-dialog:visible').count()) {
          await page.locator('.el-dialog:visible').last().locator('button')
            .filter({ hasText: /^关\s*闭$/ }).last().click({ force: true }).catch(() => {});
          await page.waitForTimeout(500);
        }
      }
      await page.waitForTimeout(600);
    } catch (err) {
      verdict = 'error';
      reason = err.message.slice(0, 80);
    }
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    log(`[${i + 1}/${files.length}] ${name} → ${verdict}${reason ? `（${reason}）` : ''} ${secs}s`);
    results.push({ file, invoiceNo, verdict, reason, occupiedBy: occupiedBy || undefined, seconds: Number(secs) });
    writeFileSync(STATE, JSON.stringify(results, null, 2));
  }

  const uploaded = results.filter((r) => r.verdict === 'accepted').length;
  // 上传与盘点共用同一个浏览器会话：省掉一次启动 + 一次 SSO 登录（约 12 秒）
  if (uploaded > 0 && !args.includes('--no-snapshot')) {
    console.log('\n════════ 上传后盘点（同一会话）════════');
    await snapshot(page);
  }

  // 上传后直接在同一会话里逐票核对，省掉每票重启浏览器 + 重新登录
  if (args.includes('--verify')) {
    const sampleIdx = args.indexOf('--sample');
    const SAMPLE = sampleIdx >= 0 ? Number(args[sampleIdx + 1]) || 0 : 0;   // 0=全查；N=抽查 N 张
    let verifiable = results
      .filter((r) => ['accepted', 'skipped-existing'].includes(r.verdict))
      .map((r) => r.file);
    if (SAMPLE > 0 && verifiable.length > SAMPLE) {
      const stride = Math.ceil(verifiable.length / SAMPLE);
      const picked = verifiable.filter((_, i) => i % stride === 0).slice(0, SAMPLE);
      console.log(`  抽查模式：从 ${verifiable.length} 张里抽 ${picked.length} 张核对`);
      verifiable = picked;
    }
    if (verifiable.length) {
      console.log('\n════════ 上传后逐票核对（同一会话）════════');
      const verdicts = [];
      for (const [i, f] of verifiable.entries()) {
        let v;
        try {
          v = await verifyInPage(page, f);
        } catch (err) {
          v = { ok: false, error: err.message.slice(0, 80), invoiceNo: '' };
        }
        const name = basename(f);
        if (v.error) console.log(`  ✗ [${i + 1}/${verifiable.length}] ${name}：核对异常（${v.error}）`);
        else {
          const marks = v.detail.filter((d) => d.结果 !== '✓').map((d) => `${d.字段}${d.结果}`);
          console.log(`  ${v.ok ? '✓' : '✗'} [${i + 1}/${verifiable.length}] ${name}`
            + (marks.length ? `　不一致：${marks.join('、')}` : '　关键字段一致')
            + (v.suggests.length ? `　建议补录 ${v.suggests.length} 项` : ''));
        }
        verdicts.push({ file: f, invoiceNo: v.invoiceNo, ok: v.ok, detail: v.detail, suggests: v.suggests, error: v.error });
        await closeDrawer(page);
      }
      const pass = verdicts.filter((v) => v.ok).length;
      console.log(`  核对结果：通过 ${pass}，异常 ${verdicts.length - pass}`);
      writeFileSync(resolve(STATE_DIR, 'verify.json'), JSON.stringify(verdicts, null, 2));
    }
  }

  const skipped = results.filter((r) => r.verdict === 'skipped-existing').length;
  const ok = results.filter((r) => r.verdict === 'accepted').length;
  const bad = results.filter((r) => r.verdict === 'rejected').length;
  const rest = results.length - ok - bad - skipped;
  log(`\n汇总：通过 ${ok}，跳过(已在票夹) ${skipped}，被拒 ${bad}，其他（超时/预检/异常）${rest}，总耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  writeFileSync(resolve(process.cwd(), 'upload-batch.json'), JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
