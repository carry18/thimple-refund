// 报销投送 · 可复用函数库（技能版）
// 状态文件（.env / auth.json / 截图）由 WSBX_STATE_DIR 指定，默认当前工作目录。
import { readFileSync, existsSync } from 'node:fs';
import { STATE_DIR, PORTAL, WSBX_MAP, WALLET_URL, sleep, loadEnv } from './paths.mjs';
export { STATE_DIR, PORTAL, WSBX_MAP, WALLET_URL, sleep, loadEnv };
import { resolve, basename } from 'node:path';
import { closeDrawer } from './verify.mjs';
import { findLoc, pickCss, cssCandidates, loadSelectors, gotoInvoicePage } from './sel.mjs';


/** 读取 .env（STATE_DIR/.env），不覆盖已有环境变量 */

/** 等统一认证的密码表单就绪。
 *  SSO 页面是渐进渲染的：#i_user 常先挂载，#i_pass 晚几百毫秒才出现，直接 fill 会 30s 超时。
 *  停顿期间也可能被跳到「实名认证/无密码登录」页签，需要切回「用户密码登录」。 */
/** 页面是否已经进入 wsbx 应用（SSO 直接放行或已有会话）——这是登录成功的唯一判据 */
export async function walletReady(page) {
  if (WALLET_URL.test(page.url())) return true;
  return !!(await findLoc(page, 'wallet.menu', { timeout: 300 }));
}

/** 等密码表单就绪。SSO 是渐进渲染：#i_pass 常晚于 #i_user 挂载；
 *  也可能页面已被放行跳走，这时返回 false 而不是干等。 */
async function waitPasswordForm(page, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await walletReady(page)) return false;          // 已进票夹，不需要表单
    if (await findLoc(page, 'sso.pass', { timeout: 300 })) return true;
    if (!/id\.tsinghua\.edu\.cn/.test(page.url())) return false; // 页面已跳走
    const tab = await findLoc(page, 'sso.tab', { timeout: 200 });
    if (tab) await tab.loc.click({ force: true }).catch(() => {});
    await sleep(500);
  }
  return !!(await findLoc(page, 'sso.pass', { timeout: 300 }));
}

/** 登录统一认证（只在确实停在认证页且密码框可见时填表） */
export async function submitCredentials(page) {
  if (!process.env.INFO_USER || !process.env.INFO_PASS) {
    throw new Error('缺少凭据：请在 .env 填 INFO_USER / INFO_PASS');
  }
  if (await walletReady(page)) return;                  // 已登录，直接停在这里
  if (!(await waitPasswordForm(page))) {
    if (await walletReady(page)) return;
    throw new Error('统一认证页未出现密码输入框（可能被验证码/风控拦截），请人工确认');
  }
  try {
    const user = await findLoc(page, 'sso.user', { timeout: 8_000 });
    if (!user) throw new Error('统一认证页找不到用户名输入框（页面可能改版，请运行 node probe.mjs 自检）');
    await user.loc.fill(process.env.INFO_USER, { timeout: 8_000 });
    await sleep(400);
    if (await walletReady(page)) return;                // 填完用户名页面已被放行
    const pass = await findLoc(page, 'sso.pass', { timeout: 8_000 });
    if (!pass) throw new Error('统一认证页找不到密码输入框（页面可能改版，请运行 node probe.mjs 自检）');
    await pass.loc.fill(process.env.INFO_PASS, { timeout: 8_000 });
    await sleep(400);
    if (await walletReady(page)) return;
    const submit = await findLoc(page, 'sso.submit', { timeout: 4_000 });
    if (!submit) throw new Error('统一认证页找不到登录按钮（页面可能改版，请运行 node probe.mjs 自检）');
    await submit.loc.click({ timeout: 8_000 });
  } catch (err) {
    if (await walletReady(page)) return;                // 表单在操作途中被销毁＝已跳走
    throw err;
  }
}

/** 等 URL 连续稳定 ~1.5s，视为多段跳转结束 */
export async function waitUrlSettled(page, maxMs = 30_000) {
  let last = '';
  let stable = 0;
  for (let i = 0; i < Math.ceil(maxMs / 500); i++) {
    const u = page.url();
    if (u === last) { if (++stable >= 3) return; } else { stable = 0; last = u; }
    await page.waitForTimeout(500);
  }
}

/** 等页面进入「认证表单」或「wsbx 应用已就绪」两种状态之一 */
export async function waitLoginOrApp(page, timeout = 90_000) {
  const probe = {
    userCss: cssCandidates('sso.user'),
    menuCss: cssCandidates('wallet.menu'),
    menuText: loadSelectors().entries['wallet.menu'].menuText || '我的票夹',
  };
  await page.waitForFunction((p) => {
    const onIdForm = p.userCss.some((s) => { try { return !!document.querySelector(s); } catch { return false; } });
    const appReady = p.menuCss.some((s) => {
      try { return [...document.querySelectorAll(s)].some((e) => (e.textContent || '').includes(p.menuText)); }
      catch { return false; }
    });
    return onIdForm || appReady;
  }, probe, { timeout, polling: 250 });
}

/** 打开 wsbx，必要时登录，点侧栏进入「我的票夹」(/wsyy/fpgl) */
export async function loginAndGotoWallet(page) {
  await page.goto(WSBX_MAP, { waitUntil: 'domcontentloaded', timeout: 60_000 });

  // SSO 跳转可能延迟数秒才发生，不能用「URL 稳定」判断，只能等 UI 特征
  await waitLoginOrApp(page);

  for (let attempt = 0; attempt < 3; attempt++) {
    // 先看结果：已经进了票夹（SSO 放行/信任浏览器）就完全不碰认证表单
    if (await walletReady(page)) break;
    if (!(await findLoc(page, 'sso.user', { timeout: 500 }))) break;
    try {
      await submitCredentials(page);
    } catch (err) {
      // 提交过程中页面已跳进票夹时不算失败
      if (!(await walletReady(page))) throw err;
    }
    await waitLoginOrApp(page, 120_000);
  }
  if (!(await walletReady(page)) && await findLoc(page, 'sso.user', { timeout: 500 })) {
    throw new Error('登录后仍停留在统一认证页：检查 INFO_USER/INFO_PASS，或是否出现验证码');
  }

  // /wsyy/fpgl 直连 404，必须点侧栏进入
  if (!WALLET_URL.test(page.url())) {
    const entryHit = await findLoc(page, 'wallet.menu', { timeout: 15_000 });
    if (!entryHit) throw new Error('找不到侧栏「我的票夹」入口（页面可能改版，请运行 node probe.mjs 自检）');
    const entry = entryHit.loc;
    // 首屏数据加载时 Element UI 遮罩会拦截点击
    await page.locator(cssCandidates('wallet.loadingMask')[0]).first()
      .waitFor({ state: 'hidden', timeout: 30_000 }).catch(() => {});
    for (let i = 0; i < 3; i++) {
      await entry.click({ timeout: 10_000 }).catch(async () => {
        await entry.evaluate((el) => el.click());
      });
      const ok = await page.waitForURL(WALLET_URL, { timeout: 10_000 }).then(() => true).catch(() => false);
      if (ok) break;
    }
    if (!WALLET_URL.test(page.url())) throw new Error('点击「我的票夹」后未进入票夹页');
  }
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
  await sleep(2000);
}

/** 列出票夹里的发票，返回 [{发票号, 开票日期, 开票方名称, 发票内容, 票面金额, ...}]
 *  注意：单元格被 Element UI 标了 is-hidden，innerText 取不到，必须用 textContent */
export async function listInvoices(page) {
  const picked = await pickCss(page, 'wallet.table');
  if (!picked) throw new Error('票夹列表表格未找到（页面可能改版，请运行 node probe.mjs 自检）');
  return page.evaluate((tableCss) => {
    const table = document.querySelector(tableCss);
    const heads = [...table.querySelectorAll('.el-table__header-wrapper th')]
      .map((th) => (th.textContent || '').trim() || 'select');
    const rows = [...table.querySelectorAll('.el-table__body-wrapper tr')];
    return rows.map((tr) => {
      const cells = [...tr.querySelectorAll('td')].map((td) => (td.textContent || '').trim());
      const obj = {};
      heads.forEach((h, i) => { obj[h] = cells[i] ?? ''; });
      return obj;
    }).filter((o) => Object.values(o).filter(Boolean).length > 3);
  }, picked.css);
}

/** 全部页的票夹行：翻页读、按发票号去重，读完回到第 1 页。
 *  票夹默认 20 条/页 —— 只读当前页会把 48 条读成 20 条（snapshot / 预算 / 断点续传都会算错）。 */
export async function listAllInvoices(page) {
  const all = new Map();
  const add = (rows) => { for (const r of rows) { const k = String(r['发票号'] || '').replace(/\s/g, ''); if (k) all.set(k, r); } };
  add(await listInvoices(page));
  const next = page.locator('.el-pagination .btn-next').first();
  const prev = page.locator('.el-pagination .btn-prev').first();
  for (let guard = 0; guard < 30; guard++) {
    if (!(await next.count()) || await next.isDisabled().catch(() => true)) break;
    await next.click();
    await page.waitForTimeout(800);
    add(await listInvoices(page));
  }
  for (let guard = 0; guard < 30; guard++) {
    if (!(await prev.count()) || await prev.isDisabled().catch(() => true)) break;
    await prev.click();
    await page.waitForTimeout(500);
  }
  return [...all.values()];
}

/** 上传附件到指定发票的「明细及附件」抽屉
 *  @param {import('playwright').Page} page 已停在 /wsyy/fpgl
 *  @param {string} invoiceNo 发票号（前缀匹配）
 *  @param {'明细清单'|'通知'|'审批表'|'其他'} category
 *  @param {string[]} files 绝对路径
 */
export async function uploadAttachments(page, invoiceNo, category, files) {
  const rowCss = cssCandidates('wallet.fixedRows')[0];
  const drawerCss = cssCandidates('drawer.body')[0];
  // 票夹 20 条/页：目标票不在当前页时「明细及附件」入口根本不在 DOM 里 → 先翻页
  await gotoInvoicePage(page, invoiceNo);
  const openDrawer = async () => {
    const row = page.locator(rowCss, { hasText: invoiceNo });
    const link = await findLoc(row, 'drawer.openLink', { timeout: 3000 });
    if (!link) throw new Error(`找不到「明细及附件」入口（票号 ${invoiceNo}；页面可能改版，请运行 node probe.mjs 自检）`);
    await link.loc.click();
    await sleep(2000);
    return page.locator(drawerCss).last();
  };
  const rowCount = (drawer) => drawer.locator('tr').evaluateAll((els) =>
    els.filter((e) => /预览/.test(e.innerText || '')).length);

  let drawer = await openDrawer();
  try {
    const before = await rowCount(drawer);

    const dragEntry = await findLoc(drawer, 'upload.dragEntry', { timeout: 3000 });
    if (!dragEntry) throw new Error('抽屉内找不到「拖拽上传」入口（页面可能改版，请运行 node probe.mjs 自检）');
    await dragEntry.loc.click();
    await sleep(1200);

    // 上传区名称随票种变化：铁路票是「明细清单」，住宿票是「住宿费水单」。按别名解析（selectors.json zoneAliases）。
    const wanted = loadSelectors().zoneAliases?.[category] || [category];
    const zones = page.locator(cssCandidates('upload.zones')[0]);
    const zoneList = await zones.evaluateAll((els) => els.map((e) => (e.innerText || '').replace(/\s+/g, ' ')));
    let zoneIndex = -1;
    for (const name of wanted) {
      zoneIndex = zoneList.findIndex((t) => t.includes(name + '类型'));
      if (zoneIndex >= 0) break;
    }
    if (zoneIndex < 0) {
      throw new Error(`找不到分类「${category}」的上传区；当前票种可选：${zoneList.map((t) => (t.match(/([\u4e00-\u9fa5]+)类型/) || [])[1]).filter(Boolean).join(' / ')}`);
    }
    const zone = zones.nth(zoneIndex);
    const zoneName = (zoneList[zoneIndex].match(/([\u4e00-\u9fa5]+)类型/) || [])[1];
    for (const f of files) {
      if (!existsSync(f)) throw new Error(`文件不存在: ${f}`);
      const name = basename(f);
      const b64 = readFileSync(f).toString('base64');
      const ext = name.split('.').pop().toLowerCase();
      const mime = {
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
        pdf: 'application/pdf', ofd: 'application/ofd',
      }[ext] || 'application/octet-stream';
      // 拖拽区不接受 setInputFiles/filechooser，只能派发 drop 事件
      await zone.locator(cssCandidates('upload.dragger')[0]).first().evaluate((el, { b64, name, mime }) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], name, { type: mime }));
        for (const type of ['dragenter', 'dragover', 'drop']) {
          el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
        }
      }, { b64, name, mime });
      await page.getByText(name, { exact: false }).first()
        .waitFor({ state: 'visible', timeout: 30_000 });
      await sleep(600);
    }

    // 「确定」提交；「关闭」会丢弃暂存文件。确定是写操作，须过 selectors.json 的语义门
    const modal = page.locator(cssCandidates('upload.dialog')[0]).last();
    const confirm = await findLoc(modal, 'upload.confirm', { timeout: 4000 });
    if (!confirm) throw new Error('上传弹窗找不到「确定」按钮（页面可能改版，请运行 node probe.mjs 自检）');
    await confirm.loc.click();
    await sleep(2500);

    // 关抽屉再重开（抽屉遮罩会拦截点击），用行数校验
    await page.locator(cssCandidates('drawer.wrapper')[0]).last()
      .locator('button:visible').filter({ hasText: '关闭' }).first().click();
    await sleep(1500);
    drawer = await openDrawer();
    const after = await rowCount(drawer);
    if (after !== before + files.length) {
      throw new Error(`附件行数校验失败：上传前 ${before}，预期 ${before + files.length}，实际 ${after}`);
    }
    return { before, after, zoneName };
  } finally {
    // 校验用的抽屉必须关掉：残留抽屉的遮罩会挡住调用方随后的「明细及附件」点击
    await closeDrawer(page);
  }
}

/** 删除指定发票的全部附件（清理测试数据用） */
export async function clearAttachments(page, invoiceNo) {
  const row = page.locator(cssCandidates('wallet.fixedRows')[0], { hasText: invoiceNo });
  const link = await findLoc(row, 'drawer.openLink', { timeout: 3000 });
  if (!link) throw new Error(`找不到「明细及附件」入口（票号 ${invoiceNo}）`);
  await link.loc.click();
  await sleep(2500);
  const drawer = page.locator(cssCandidates('drawer.body')[0]).last();
  const rowCount = () => drawer.locator('tr').evaluateAll((els) =>
    els.filter((e) => /预览/.test(e.innerText || '')).length);
  let n = await rowCount();
  while (n > 0) {
    const del = await findLoc(drawer, 'drawer.attachDelete', { timeout: 2000 });
    if (!del) throw new Error('找不到附件删除按钮（页面可能改版，请运行 node probe.mjs 自检）');
    await del.loc.click();
    await sleep(1200);
    const ok = await findLoc(page, 'msgbox.confirm', { timeout: 1500 });
    if (ok) await ok.loc.click();
    await sleep(2500);
    n = await rowCount();
  }
  return n;
}
