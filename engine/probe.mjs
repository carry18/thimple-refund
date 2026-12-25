#!/usr/bin/env node
// 页面结构自检：逐项验证 selectors.json 的关键定位，输出报告并与上次基线对比
// 用法：node probe.mjs [--save-fixtures]
//   退出码 0 全绿 / 2 有自愈项 / 3 有失效项
//   pipeline 同会话调用：const { probePage } = await import('./probe.mjs')
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { STATE_DIR, loadEnv, loginAndGotoWallet, listInvoices } from './lib/upload.mjs';
import { readDrawer, closeDrawer } from './lib/verify.mjs';
import { findLoc, pickCss, cssCandidates } from './lib/sel.mjs';

const here = dirname(fileURLToPath(import.meta.url));

// 这些定位失效会让上传/写回出错，属于"必须全绿"项；其余失效只降级
const REQUIRED = ['wallet.menu', 'wallet.table', 'upload.opener', 'upload.dialog',
  'upload.fileInput', 'upload.confirm', 'drawer.open', 'drawer.footerClose'];

/** 在已登录票夹的页面上跑一遍结构自检。返回 { report, failedRequired, anyHealed } */
export async function probePage(page) {
  const report = [];
  const check = (id, status, note = '') => {
    report.push({ id, status, note });
    const icon = { ok: '✓', healed: '⚕', fail: '✗', skip: '·' }[status];
    const tag = { ok: '', healed: '（首选失效，fallback 命中并已写回）', fail: '（失效）', skip: '' }[status];
    console.log(`  ${icon} ${id}${tag}${note ? `　${note}` : ''}`);
  };
  const probe = async (id, opts = {}) => {
    const hit = await findLoc(page, id, { timeout: 4000, ...opts });
    check(id, !hit ? 'fail' : hit.healed ? 'healed' : 'ok');
    return hit;
  };

  // 1) 票夹页
  await probe('wallet.menu');
  const tbl = await pickCss(page, 'wallet.table');
  check('wallet.table', !tbl ? 'fail' : tbl.healed ? 'healed' : 'ok');

  // 2) 上传弹窗（只检查定位，不选择文件、不提交）
  const opener = await probe('upload.opener');
  if (opener) {
    await opener.loc.click().catch(() => {});
    await page.waitForTimeout(1200);
    const dialog = await probe('upload.dialog');
    if (dialog) {
      const fi = await findLoc(dialog.loc, 'upload.fileInput', { timeout: 3000, state: 'attached' });
      check('upload.fileInput', !fi ? 'fail' : fi.healed ? 'healed' : 'ok');
      const confirm = await findLoc(dialog.loc, 'upload.confirm', { timeout: 3000 });
      check('upload.confirm', !confirm ? 'fail' : confirm.healed ? 'healed' : 'ok');
    } else {
      check('upload.fileInput', 'skip', '弹窗未打开');
      check('upload.confirm', 'skip', '弹窗未打开');
    }
    // 本站「文件上传识别」弹窗不吃 Escape（可见的「取消」按钮也没有）→ 关不掉就 reload 票夹页清遮罩。
    // 登录态在 cookie 里，刷新后仍在票夹页；不刷新的话，后面的抽屉自检会被遮罩拦住 30s。
    if (await page.locator(cssCandidates('upload.dialog')[0]).count()) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
      await page.locator(cssCandidates('wallet.table')[0]).first()
        .waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {});
      await page.waitForTimeout(800);
      console.log('  ↻ 上传弹窗关不掉 → 已刷新票夹页清理遮罩');
    }
  } else {
    check('upload.dialog', 'skip', '入口未找到');
    check('upload.fileInput', 'skip', '入口未找到');
    check('upload.confirm', 'skip', '入口未找到');
  }

  // 3) 明细抽屉（票夹为空则跳过）
  const rows = await listInvoices(page).catch(() => []);
  const firstNo = rows.find((r) => r['发票号'])?.['发票号'];
  if (!firstNo) {
    check('drawer.open', 'skip', '票夹为空');
    check('drawer.footerClose', 'skip', '票夹为空');
  } else {
    const st = await readDrawer(page, String(firstNo).trim());
    check('drawer.open', st ? 'ok' : 'fail', st ? '' : `票号 ${firstNo}`);
    if (st) {
      await probe('drawer.footerClose');
      await closeDrawer(page);
    } else {
      check('drawer.footerClose', 'skip', '抽屉未打开');
    }
  }

  // 4) 报告与基线对比
  const out = resolve(STATE_DIR, 'probe-report.json');
  let prev = null;
  if (existsSync(out)) { try { prev = JSON.parse(readFileSync(out, 'utf8')); } catch { /* 基线损坏重写 */ } }
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(out, JSON.stringify({ time: new Date().toISOString(), checks: report }, null, 2));
  if (prev?.checks) {
    const pmap = Object.fromEntries(prev.checks.map((c) => [c.id, c.status]));
    const diffs = report.filter((c) => pmap[c.id] && pmap[c.id] !== c.status)
      .map((c) => `${c.id}: ${pmap[c.id]} → ${c.status}`);
    if (diffs.length) {
      console.log('\n  与上次基线对比有变化：');
      for (const d of diffs) console.log(`   ± ${d}`);
    }
  }
  return {
    report,
    failedRequired: report.filter((c) => c.status === 'fail' && REQUIRED.includes(c.id)).map((c) => c.id),
    anyHealed: report.some((c) => c.status === 'healed'),
  };
}

/** 自检全绿时保存页面夹具（供离线测试用；含票面信息，勿随包分发） */
async function saveFixtures(page) {
  const dir = resolve(here, 'fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, 'wallet.html'), await page.content());
  const rows = await listInvoices(page).catch(() => []);
  const no = rows.find((r) => r['发票号'])?.['发票号'];
  if (no) {
    await readDrawer(page, String(no).trim());
    const html = await page.evaluate(
      (css) => document.querySelector(css)?.outerHTML || '', cssCandidates('drawer.body')[0]);
    writeFileSync(resolve(dir, 'drawer.html'), html);
    await closeDrawer(page);
  }
  console.log('  夹具已保存到 scripts/fixtures/（含票面信息，勿分发）');
}

async function main() {
  loadEnv();
  if (!process.env.INFO_USER || !process.env.INFO_PASS) {
    console.error('缺少凭据：请在 .env 填 INFO_USER / INFO_PASS');
    process.exit(1);
  }
  console.log('══ 页面结构自检（selectors.json）══');
  const browser = await chromium.launch({ channel: 'chrome', headless: false });
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
  let res;
  try {
    await loginAndGotoWallet(page);
    res = await probePage(page);
    if (!res.failedRequired.length && process.argv.includes('--save-fixtures')) await saveFixtures(page);
  } finally {
    await browser.close();
  }
  if (res.failedRequired.length) {
    console.log(`\n自检未通过：${res.failedRequired.join('、')} 定位失效`);
    console.log('把 输出/probe-report.json 与页面快照交给 agent，适配 selectors.json 后重跑本命令验证。');
    process.exit(3);
  }
  console.log(`\n自检通过${res.anyHealed ? '（含自愈项，详见 输出/selector-changelog.jsonl）' : ''}，报告：${resolve(STATE_DIR, 'probe-report.json')}`);
  process.exit(res.anyHealed ? 2 : 0);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
