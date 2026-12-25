// 页面内核对：在同一浏览器会话里打开某张票的「明细及附件」，与本地 PDF 比对
// 供 upload-batch 上传后直接核对，避免每票重启浏览器 + 重新登录
import { parseInvoicePdf } from './invoice-pdf.mjs';
import { findLoc, cssCandidates, loadSelectors, gotoInvoicePage } from './sel.mjs';

const marks = () => loadSelectors().marks || { drawerTableBody: 'el-table__body', drawerTableHeader: 'el-table__header' };

const normTime = (s) => {
  const n = (s || '').match(/\d{1,2}/g) || [];
  return n.length >= 2 ? `${n[0].padStart(2, '0')}:${n[1].padStart(2, '0')}` : (s || '');
};
const normPlace = (s) => (s || '').replace(/市$/, '').replace(/站$/, '').replace(/(东|南|西|北)$/, '');
const eq = (a, b) => {
  const x = (a || '').toString().trim();
  const y = (b || '').toString().trim();
  if (!x || !y) return false;
  return y.includes(x) || x.includes(y);
};
// 金额比数字：系统显示「3,120.00」、PDF 是「3120.00」，字符串包含会误判 ✗
const numEq = (a, b) => {
  const x = Number(String(a ?? '').replace(/[^\d.]/g, ''));
  const y = Number(String(b ?? '').replace(/[^\d.]/g, ''));
  return Number.isFinite(x) && Number.isFinite(y) && x === y;
};

/** 在已打开的抽屉里读一次系统侧字段（不等待异步回填） */
function readDrawerState(page) {
  const drawerCss = cssCandidates('drawer.body')[0];
  const mk = marks();
  return page.evaluate(({ drawerCss, mk }) => {
    const drawer = document.querySelector(drawerCss);
    if (!drawer) return null;
    const tables = [...drawer.querySelectorAll('table')];
    const text = (drawer.innerText || '').replace(/\s+/g, ' ');
    const pick = (label) => (text.match(new RegExp(`${label}\\s*([^\\s]*)`)) || [])[1] || '';
    const kv = { 发票号: pick('发票号'), 发票金额: pick('发票金额'), 发票内容: pick('发票内容'), 开票方名称: pick('开票方名称') };
    let travel = {};
    for (const t of tables.filter((x) => x.className.includes(mk.drawerTableBody))) {
      const tds = [...t.querySelectorAll('tr td')];
      if (tds.length >= 12) {
        const vals = tds.map((td) => {
          const v = [...td.querySelectorAll('input')].map((i) => i.value).filter(Boolean);
          return v.length ? v.join('/') : (td.textContent || '').trim();
        });
        travel = { 出差人姓名: vals[1], 出发日期: vals[2], 出发时间: vals[3], 出发地: vals[4], 到达地: vals[5],
          舱位等级: vals[6], 金额: vals[7], 证件编号: vals[8], 开票单位: vals[9], 到达日期: vals[10], 到达时间: vals[11] };
        break;
      }
    }
    let checklist = { exists: false, heads: [], values: {}, empty: [], requiredEmpty: [] };
    const headerTables = tables.filter((t) => t.className.includes(mk.drawerTableHeader));
    for (const ht of headerTables) {
      const heads = [...ht.querySelectorAll('th')].map((th) => (th.textContent || '').trim());
      if (!heads.some((h) => /姓名|酒店|出发|入住/.test(h))) continue;
      checklist.exists = true;
      checklist.heads = heads.filter(Boolean);
      // 表体必须取该表头「之后」的第一张 body：抽屉里还有附件表（附件名称/附件类型），
      // 它排在清单表前且 td 数也够，直接 tables.find 会把附件行当清单值（出差人姓名读成文件名）
      const body = tables.slice(tables.indexOf(ht) + 1)
        .find((t) => t.className.includes(mk.drawerTableBody) && t.querySelectorAll('td').length >= checklist.heads.length - 1);
      const tds = body ? [...body.querySelectorAll('tr')[0].querySelectorAll('td')] : [];
      const vals = tds.map((td) => {
        const v = [...td.querySelectorAll('input')].map((i) => i.value).filter(Boolean);
        return v.length ? v.join('/') : (td.textContent || '').trim();
      });
      checklist.heads.forEach((h, i) => {
        if (/^添加$/.test(h)) return;
        const key = h.replace(/^\*\s*/, '');
        const val = String(vals[i + 1] ?? '').trim();
        checklist.values[key] = val;
        if (!val) { checklist.empty.push(key); if (h.startsWith('*')) checklist.requiredEmpty.push(key); }
      });
      break;
    }
    return { kv, travel, checklist };
  }, { drawerCss, mk });
}

/** 抽屉里的清单/行程是接口异步回填 input 的：刚打开时 DOM 已在、值还是空。
 *  读到空值就判定"系统为空"会误报，必须等到值落地。 */
function drawerReady(state, kind) {
  if (!state) return false;
  if (!String(state.kv?.发票号 || '').trim()) return false;
  if (kind === 'train') return !!(state.travel?.出发日期 || state.travel?.金额);
  if (state.checklist?.exists) return Object.values(state.checklist.values || {}).some((v) => String(v || '').trim());
  return true;
}

/** 打开抽屉读取系统侧字段（页面必须已停在票夹）。
 *  1) 先清掉残留抽屉：投送附件后未关闭的抽屉，其遮罩会拦住列表上的点击；
 *  2) 点击后轮询重读，直到异步值回填，避免把"没加载完"当成"系统为空"。 */
export async function readDrawer(page, invoiceNo, { kind = '', retries = 20, delay = 800 } = {}) {
  if (await page.locator(cssCandidates('drawer.any')[0]).count()) {
    await closeDrawer(page);
    await page.waitForTimeout(300);
  }
  // 票夹 20 条/页：只读当前页会「找不到明细抽屉」。先翻到该票所在页（实测第 2 页丢过 1 张）。
  await gotoInvoicePage(page, invoiceNo);
  const row = page.locator(cssCandidates('wallet.fixedRows')[0], { hasText: invoiceNo });
  const link = await findLoc(row, 'drawer.openLink', { timeout: 4000 });
  if (!link) return null;   // 找不到入口（行不存在或页面改版），按"找不到明细抽屉"上报
  await link.loc.click();
  await page.waitForTimeout(600);
  let state = null;
  for (let i = 0; i < retries; i++) {
    state = await readDrawerState(page);
    if (drawerReady(state, kind)) return state;
    await page.waitForTimeout(delay);
  }
  return state;
}

/** 关闭「明细及附件」抽屉，回到列表。
 *  只点 footer 里可见的「关闭」（放弃修改，不保存），因为核对阶段是只读的。
 *  注意：关闭按钮在 .drawer-footer，不在 .drawer-body；必须按可见性过滤，
 *  否则 .last() 会命中隐藏抽屉里的同名按钮，白等默认 30s 并把后面的点击全堵死。 */
export async function closeDrawer(page) {
  const openDrawers = () => page.locator(cssCandidates('drawer.any')[0]).count();
  if (!(await openDrawers())) return true;

  const closeBtn = await findLoc(page, 'drawer.footerClose', { timeout: 1500 });

  if (closeBtn) {
    try {
      await closeBtn.loc.click({ timeout: 5000 });
    } catch {
      // 被遮罩/动画挡住时按坐标点，实测同样能关
      const box = await closeBtn.loc.boundingBox().catch(() => null);
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2).catch(() => {});
    }
  }
  await page.waitForTimeout(500);

  if (await openDrawers()) {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(400);
  }
  if (await openDrawers()) {
    await page.locator(cssCandidates('drawer.xClose')[0]).first()
      .click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
  return (await openDrawers()) === 0;
}

/** 对单张票做核对，返回结构化结果 */
export async function verifyInPage(page, pdfPath) {
  const pdf = parseInvoicePdf(pdfPath);
  const actual = await readDrawer(page, pdf.invoiceNo, { kind: pdf.kind });
  if (!actual) return { pdf, ok: false, error: '找不到明细抽屉' };
  const isTrain = pdf.kind === 'train';
  const rows = isTrain ? [
    ['发票号', pdf.invoiceNo, actual.kv['发票号'], eq, 'core'],
    ['票面金额', pdf.amount, actual.kv['发票金额'], numEq, 'core'],
    ['出发日期', pdf.date, actual.travel['出发日期'], (a, b) => a === b, 'core'],
    ['出发时间', pdf.time, normTime(actual.travel['出发时间']), (a, b) => a === b, 'core'],
    ['金额(明细)', pdf.amount, actual.travel['金额'], numEq, 'core'],
    ['出发地', normPlace(pdf.from), normPlace(actual.travel['出发地']), (a, b) => !!a && !!b && (b.includes(a) || a.includes(b)), 'minor'],
    ['到达地', normPlace(pdf.to), normPlace(actual.travel['到达地']), (a, b) => !!a && !!b && (b.includes(a) || a.includes(b)), 'minor'],
    ['出差人姓名', pdf.name, actual.travel['出差人姓名'], eq, 'minor'],
    ['舱位等级', pdf.seat, actual.travel['舱位等级'], eq, 'minor'],
  ] : [
    ['发票号', pdf.invoiceNo, actual.kv['发票号'], eq, 'core'],
    ['票面金额', pdf.total, actual.kv['发票金额'], numEq, 'core'],
    ['开票方名称', (pdf.seller || '').slice(0, 6), actual.kv['开票方名称'], eq, 'minor'],
    ['发票内容', pdf.item, actual.kv['发票内容'], eq, 'minor'],
  ];
  let coreBad = 0;
  const warns = [];
  const detail = [];
  for (const [k, exp, act, cmp, level] of rows) {
    const e = (exp || '').toString().trim();
    const a = (act || '').toString().trim();
    const ok = cmp(e, a);
    if (!ok) { if (level === 'core') coreBad++; else warns.push(k); }
    detail.push({ 字段: k, PDF: e, 系统: a || '(空)', 结果: ok ? '✓' : level === 'core' ? '✗' : '!' });
  }
  const cl = actual.checklist;
  const suggests = [];
  if (cl.exists) {
    const v = cl.values;
    if (isTrain) {
      if (!v['舱位等级'] && pdf.seat) suggests.push(['舱位等级', pdf.seat]);
      if (!v['开票单位']) suggests.push(['开票单位', '中国铁路（按票面）']);
      if (!v['出差人姓名'] && pdf.name) suggests.push(['出差人姓名', pdf.name]);
    } else {
      if (!v['出差人姓名'] && pdf.guest) suggests.push(['出差人姓名', pdf.guest]);
      if (!v['酒店名称'] && pdf.seller) suggests.push(['酒店名称', pdf.seller]);
      if (!v['入离店日期'] && pdf.stay) suggests.push(['入离店日期', pdf.stay]);
      // 「住宿单价」不能拿发票总额填：住宿票的单价是每人/每间每晚价，
      // 总额÷单价无法从票面推出（间数/晚数/合住人数都不在票上），填总额会把实报金额放大，须人工填。
      if (!v['房型'] && pdf.roomTypeStd) suggests.push(['房型', pdf.roomTypeStd]);
    }
  }
  return { pdf, ok: coreBad === 0, coreBad, warns, detail, checklist: cl, suggests, invoiceNo: pdf.invoiceNo };
}

/** 核对发现的空字段就地补录（真实键盘输入，保存按钮过 selectors.json 语义门）。
 *  返回已补字段描述数组；找不到保存按钮时不盲点，返回 filled 但 saved=false。 */
export async function fillSuggestions(page, suggests) {
  const drawerCss = cssCandidates('drawer.body')[0];
  const mk = marks();
  const filled = [];
  for (const [k, val] of suggests) {
    const idx = await page.evaluate(({ drawerCss, mk, key }) => {
      const t = [...document.querySelectorAll(`${drawerCss} .el-table`)]
        .find((x) => (x.textContent || '').includes('酒店名称'));
      if (!t) return -1;
      const heads = [...t.querySelectorAll(`.${mk.drawerTableHeader} th`)].map((th) => (th.textContent || '').trim());
      return heads.findIndex((h) => h.replace(/^\*\s*/, '') === key);
    }, { drawerCss, mk, key: k });
    if (idx < 0) continue;
    const cell = page.locator(`${drawerCss} .el-table`).filter({ hasText: '酒店名称' }).last()
      .locator(`.${mk.drawerTableBody} tr`).first().locator('td').nth(idx).locator('input').first();
    if (!(await cell.count())) continue;
    await cell.click({ force: true });
    await cell.fill('');
    await cell.type(String(val), { delay: 40 });
    await page.waitForTimeout(300);
    filled.push(`${k}=${val}`);
  }
  let saved = false;
  if (filled.length) {
    const save = await findLoc(page, 'drawer.save', { timeout: 2000 });
    if (save) { await save.loc.click(); await page.waitForTimeout(2200); saved = true; }
  }
  return { filled, saved };
}
