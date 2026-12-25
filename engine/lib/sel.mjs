// selectors.json 解析器：fallback 链定位、语义门校验、命中写回（自愈）、未识别原文记录
// 页面知识全部外置在 ../selectors.json；本模块不依赖 playwright 的浏览器实例，可安全被本地脚本引用
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATE_DIR } from './paths.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const SELECTORS_PATH = process.env.WSBX_SELECTORS
  ? resolve(process.env.WSBX_SELECTORS)
  : resolve(here, '..', 'selectors.json');

let cache = null;
export function loadSelectors(force = false) {
  if (cache && !force) return cache;
  cache = JSON.parse(readFileSync(SELECTORS_PATH, 'utf8'));
  return cache;
}
export function entry(id) {
  const e = loadSelectors().entries?.[id];
  if (!e) throw new Error(`selectors.json 缺少条目：${id}`);
  return e;
}
export function candidates(id) { return entry(id).candidates || []; }
export function cssCandidates(id) { return candidates(id).filter((c) => c.by === 'css').map((c) => c.value); }
export function patterns(id) {
  return candidates(id).filter((c) => c.by === 'pattern').map((c) => new RegExp(c.value, c.flags || ''));
}
export function anyTest(id, text) { return patterns(id).some((re) => re.test(text)); }

function toLocator(scope, c) {
  let loc;
  if (c.by === 'text') loc = scope.getByText(c.value, { exact: !!c.exact });
  else if (c.by === 'role') loc = scope.getByRole(c.role, { name: c.value });
  else loc = scope.locator(c.value);
  if (c.hasText) loc = loc.filter({ hasText: c.hasText });
  return loc;
}

/** 同步构造全部候选定位（供需要自行遍历的场景） */
export function buildLocators(scope, id) {
  return candidates(id)
    .filter((c) => c.by !== 'pattern')
    .map((c, index) => ({ loc: toLocator(scope, c), candidate: c, index }));
}

/** 语义门：定位到的元素其祖先（或自身）文本必须包含指定内容。
 *  写操作采用非首选候选前必须通过，防止"找错元素也照点"。 */
async function gateOk(loc, gate) {
  if (!gate) return true;
  try {
    return await loc.first().evaluate((node, g) => {
      const anc = g.ancestor ? node.closest(g.ancestor) : node;
      const t = ((anc && (anc.innerText || anc.textContent)) || '').replace(/\s+/g, '');
      return t.includes(String(g.contains).replace(/\s+/g, ''));
    }, gate);
  } catch { return false; }
}

/** 自愈：把命中的非首选候选提为首选，写回 selectors.json 并记 changelog。WSBX_NO_HEAL=1 可关闭写回 */
export function heal(id, idx, ctx = '') {
  if (idx <= 0 || process.env.WSBX_NO_HEAL === '1') return;
  try {
    const data = loadSelectors();
    const e = data.entries[id];
    if (!e?.candidates?.[idx]) return;
    const [hit] = e.candidates.splice(idx, 1);
    e.candidates.unshift(hit);
    data.updated = new Date().toISOString().slice(0, 10);
    writeFileSync(SELECTORS_PATH, JSON.stringify(data, null, 2) + '\n');
    mkdirSync(STATE_DIR, { recursive: true });
    appendFileSync(resolve(STATE_DIR, 'selector-changelog.jsonl'),
      JSON.stringify({ time: new Date().toISOString(), id, adopted: hit, ctx }) + '\n');
    console.log(`  ⚕ 选择器自愈 ${id} → ${hit.value}${ctx ? `（${ctx}）` : ''}，已写回 selectors.json`);
  } catch (err) {
    console.log(`  ⚠ 选择器写回失败（${id}）：${err.message}`);
  }
}

/** 按 fallback 链定位：返回 { loc, via, healed } 或 null。
 *  risk=write 的条目，非首选候选必须通过 gate 语义门才会被采用。 */
export async function findLoc(scope, id, { timeout = 1200, state = 'visible' } = {}) {
  const e = entry(id);
  for (const [i, c] of (e.candidates || []).entries()) {
    if (c.by === 'pattern') continue;
    const all = toLocator(scope, c);
    const loc = (state==='visible' ? all.filter({visible:true}) : all).first();
    const ok = await loc.waitFor({ state, timeout }).then(() => true).catch(() => false);
    if (!ok) continue;
    if (i > 0 && e.risk === 'write' && !(await gateOk(loc, e.gate))) continue;
    if (i > 0) heal(id, i, 'findLoc');
    return { loc, via: i, healed: i > 0 };
  }
  return null;
}

/** 定位并点击；未命中返回 null（调用方决定降级） */
export async function clickFirst(scope, id, { timeout = 1200, clickTimeout = 8000, force = false } = {}) {
  const hit = await findLoc(scope, id, { timeout });
  if (!hit) return null;
  await hit.loc.click({ timeout: clickTimeout, force });
  return hit;
}

/** 在页面上下文里挑一个存在的 CSS 候选（供 page.evaluate 型读取使用）。
 *  返回 { css, via, healed } 或 null */
export async function pickCss(page, id) {
  const list = cssCandidates(id);
  const idx = await page.evaluate((ls) =>
    ls.findIndex((s) => { try { return !!document.querySelector(s); } catch { return false; } }), list);
  if (idx > 0) heal(id, idx, 'pickCss');
  return idx >= 0 ? { css: list[idx], via: idx, healed: idx > 0 } : null;
}

/** 判定原文未命中时记录原文，供人工归位到 selectors.json（不自动归类，避免误判） */
export function recordUnmatched(kind, text) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    appendFileSync(resolve(STATE_DIR, 'unmatched-patterns.jsonl'),
      JSON.stringify({ time: new Date().toISOString(), kind, text: String(text).slice(0, 500) }) + '\n');
  } catch { /* 记录失败不影响主流程 */ }
}

/** 在票夹里翻页找到某张票所在页（票夹默认 20 条/页）。
 *  verify / 上传附件只能点当前页的行；不翻页时第 2 页起的票会报
 *  「找不到明细及附件入口 / 找不到明细抽屉」——不是票的问题。
 *  返回 true 表示当前页已含该票（停在该页）；false 表示全表找不到。 */
export async function gotoInvoicePage(page, invoiceNo) {
  const want = String(invoiceNo || '').replace(/\s/g, '');
  if (!want) return false;
  const pageHas = async () => {
    const picked = await pickCss(page, 'wallet.table');
    if (!picked) return false;
    return page.evaluate(({ css, want }) => {
      const table = document.querySelector(css);
      if (!table) return false;
      const rows = [...table.querySelectorAll('.el-table__body-wrapper tr')];
      return rows.some((tr) => (tr.textContent || '').replace(/\s/g, '').includes(want));
    }, { css: picked.css, want });
  };
  if (await pageHas()) return true;
  const prev = page.locator('.el-pagination .btn-prev').first();
  for (let guard = 0; guard < 30; guard++) {
    if (!(await prev.count()) || await prev.isDisabled().catch(() => true)) break;
    await prev.click(); await page.waitForTimeout(400);
  }
  for (let guard = 0; guard < 30; guard++) {
    if (await pageHas()) return true;
    const next = page.locator('.el-pagination .btn-next').first();
    if (!(await next.count()) || await next.isDisabled().catch(() => true)) break;
    await next.click(); await page.waitForTimeout(700);
  }
  return pageHas();
}
