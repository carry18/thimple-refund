// 无名单 / 乱目录时的「支队归组」：
//   1) 用火车票的「乘车日期」做锚点，把日期间隔 ≤ gapDays 的连成一簇 → 一个支队
//   2) 酒店等无乘车日期的发票，用文本里的入离日期落到日期簇
//   3) 队内按票面姓名归人（票面姓名 → 人；材料跟发票 → 跟着人）
// 只是梳理用的附加产物（支队归组.json），不改投送清单、不动原文件。
import { parseInvoicePdf } from './invoice-pdf.mjs';
import { extractCached } from './cache.mjs';
import { isName } from './roster.mjs';

const pad = (n) => String(n).padStart(2, '0');
const compact = (d) => String(d || '').replace(/[^\d]/g, '').slice(0, 8);

/** 文本里的 YYYYMMDD 日期（支持 2026-11-29 / 2026年11月29日 / 2026.11.29） */
export function datesIn(text) {
  const out = new Set();
  const re = /(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/g;
  for (const m of String(text ?? '').matchAll(re)) out.add(`${m[1]}${pad(m[2])}${pad(m[3])}`);
  return [...out].sort();
}

/** 住宿入离日期：M-D 至 M-D 区间（发票备注「订单日期:11-29至11-30,共1天,共6间」）→ 补年份逐日展开 */
export function stayDatesIn(text, year = '') {
  const s = String(text ?? '');
  const out = new Set(datesIn(s));   // 带年份的入住/离店日期
  const re = /(?<!\d)(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?\s*(?:至|到|~|～|—|–|－|-)\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/g;
  for (const m of s.matchAll(re)) {
    const [, m1, d1, m2, d2] = m.map(Number);
    if (m1 < 1 || m1 > 12 || m2 < 1 || m2 > 12 || d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31) continue;
    const y = Number(year) || Number((s.match(/20\d{2}/) || [])[0]) || new Date().getFullYear();
    let cur = new Date(Date.UTC(y, m1 - 1, d1));
    let end = new Date(Date.UTC(y, m2 - 1, d2));
    if (end < cur) end = new Date(Date.UTC(y + 1, m2 - 1, d2));
    for (let i = 0; i < 62 && cur <= end; i++) {
      out.add(`${cur.getUTCFullYear()}${pad(cur.getUTCMonth() + 1)}${pad(cur.getUTCDate())}`);
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }
  return [...out].sort();
}

const dayNum = (s) => Math.floor(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) / 86400000);
export const daysBetween = (a, b) => Math.abs(dayNum(a) - dayNum(b));

/** 把日期按「相邻间隔 ≤ gapDays 天」连成簇 → [{ dates, start, end }] */
export function clusterDates(dates, gapDays = 2) {
  const arr = [...new Set((dates || []).map(compact).filter((d) => /^20\d{6}$/.test(d)))].sort();
  const clusters = [];
  let cur = [];
  for (const d of arr) {
    if (cur.length && daysBetween(cur[cur.length - 1], d) > gapDays) {
      clusters.push(cur); cur = [];
    }
    cur.push(d);
  }
  if (cur.length) clusters.push(cur);
  return clusters.map((ds) => ({ dates: ds, start: ds[0], end: ds[ds.length - 1] }));
}

const inRange = (d, c) => d >= c.start && d <= c.end;
const shortDay = (s) => `${s.slice(4, 6)}-${s.slice(6, 8)}`;
// 「住宿服务 / 餐饮服务 / 会议费 …」这类发票项目名不是人名（isName 拦不住 4 字服务名）
const SERVICE_WORD = /(服务|住宿|餐饮|会议|保险|交通|运输|票务|印刷|租赁)/;

/** 发票自身能提供的「行程日期」：火车票=train.date（乘车日）；住宿=入离日期（备注/文本）；其它=文本日期 */
function invoiceDates(r) {
  let pdf = null;
  try { pdf = parseInvoicePdf(r.file); } catch { /* 忽略单张解析失败 */ }
  let text = '';
  try { text = extractCached(r.file).text || ''; } catch { /* 无缓存/无文本 */ }
  const anchor = new Set();
  if (pdf && pdf.kind === 'train' && pdf.date) anchor.add(compact(pdf.date));
  const year = String(pdf?.issueDate || '').slice(0, 4);
  const issue = compact(pdf?.issueDate || '');
  for (const d of stayDatesIn(text, year)) if (d !== issue) anchor.add(d);
  // anchor = 交通乘车日 + 住宿入离日（联合判定）；开票日期等其余文本日期只进 dates 作辅助落簇
  const dates = new Set([...anchor, ...datesIn(text)]);
  return { pdf, anchor: [...anchor].sort(), dates: [...dates].sort() };
}

/**
 * @param {Array} results buildManifest 的 results
 * @param {Array} invoices invoices.json 的数组（取「发票内容」里的人名）
 * @param {{gapDays?: number}} opts
 */
export function buildTeamClusters(results, invoices = [], { gapDays = 2 } = {}) {
  const invRows = results.filter((r) => r.category === '发票源文件' && r.invoice && r.invoice['发票号']);
  const items = invRows.map((r) => ({ r, no: String(r.invoice['发票号']), ...invoiceDates(r) }));

  // 锚点：火车票乘车日期 + 住宿入离日期 联合判定（开票日期只做辅助落簇，不做锚点）
  const anchorDates = [...new Set(items.flatMap((x) => x.anchor))];
  const clusters = clusterDates(anchorDates, gapDays);

  const teams = clusters.map((c, i) => ({
    id: i + 1,
    label: `${shortDay(c.start)}~${shortDay(c.end)}`,
    start: c.start, end: c.end,
    dates: c.dates,
    invoiceNos: [], persons: [], materialFiles: [],
  }));
  const byNo = new Map(teams.flatMap((t) => t.invoiceNos.map((n) => [n, t])));

  const unassignedInvoices = [];
  for (const x of items) {
    const t = teams.find((t) => x.dates.some((d) => inRange(d, t)));
    if (t) { t.invoiceNos.push(x.no); byNo.set(x.no, t); } else unassignedInvoices.push(x.no);
  }

  // 队内按票面姓名归人：发票内容首段「姓名-出发-到达…」
  for (const inv of invoices) {
    const no = String(inv['发票号'] || '');
    const t = byNo.get(no);
    if (!t) continue;
    const content = String(inv['发票内容'] || inv['内容'] || '');
    const name = content.split('-')[0].trim();
    if (isName(name) && !SERVICE_WORD.test(name) && !t.persons.includes(name)) t.persons.push(name);
  }
  for (const t of teams) t.persons.sort();

  // 材料：按匹配到的发票归队；没匹配到发票的，用自己文本里的日期落簇
  const unmatched = [];
  for (const r of results) {
    if (r.category === '发票源文件') continue;
    let t = r.invoice ? byNo.get(String(r.invoice['发票号'] || '')) : null;
    if (!t) {
      let ds = [];
      try { ds = datesIn(extractCached(r.file).text || ''); } catch { /* 忽略 */ }
      t = teams.find((tt) => ds.some((d) => inRange(d, tt)));
    }
    if (t) t.materialFiles.push(r.file);
    else unmatched.push(r.file);
  }

  return {
    method: 'date-cluster',
    gapDays,
    generatedAt: new Date().toISOString(),
    teams: teams.map((t) => ({
      ...t, invoiceCount: t.invoiceNos.length, materialCount: t.materialFiles.length,
    })),
    unassignedInvoiceNos: unassignedInvoices,
    unmatchedFiles: unmatched,
  };
}
