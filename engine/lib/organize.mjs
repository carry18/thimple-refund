// 材料梳理：扫描文件夹 → 提取文本/OCR → 打分匹配发票 + 判定分类 → 产出可复核清单
// 纯本地分析，不接触网站；不确定的行标「确认=N」，人工改 Y 才会投送。
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename, relative, dirname, resolve } from 'node:path';
import { extractCached, saveCache } from './cache.mjs';
import { snapName, isName } from './roster.mjs';

const CATEGORY_RULES = [
  { re: /水单|流水|folio|住宿|房号|房间|入住|退房|酒店|宾馆/i, category: '明细清单', why: '水单/流水' },
  { re: /保单|保险|投保|被保险人|保障明细/i, category: '明细清单', why: '保险材料' },
  { re: /支付|付款|实付|转账|账单|订单|下单|携程|去哪儿|飞猪|12306|值机|收款方/i, category: '其他', why: '支付/订单凭证' },
  { re: /二等座|票价|价格|比价/i, category: '其他', why: '二等座价格证明' },
  { re: /说明|情况|模板|丢失|改签|退票|自担|自行承担|闭环|免住宿/i, category: '其他', why: '情况说明' },
];

function walk(dir, skip = (p, name) => false) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (skip(p, name)) continue;
    const isDir = statSync(p).isDirectory();
    // 约定：`_` 开头的目录是暂存/备份（如 _已入库附件），一律不参与梳理
    if (isDir && name.startsWith('_')) continue;
    if (isDir) out.push(...walk(p, skip));
    else out.push(p);
  }
  return out;
}

const digits = (s) => String(s ?? '').replace(/[^\d]/g, '');
const num = (s) => {
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  const m = String(s ?? '').replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  return m ? Number(m[1]) : null;
};
const dates = (s) => {
  const out = new Set();
  for (const m of String(s ?? '').matchAll(/(20\d{2})[-/.年]?(\d{1,2})[-/.月]?(\d{1,2})/g)) {
    out.add(`${m[1]}${m[2].padStart(2, '0')}${m[3].padStart(2, '0')}`);
  }
  return [...out];
};
/** 兼容两种清单来源：票夹原始行（票面金额/开票方名称）与 scan 产出（金额/开票方） */
const field = (inv, ...names) => {
  for (const n of names) if (inv[n] !== undefined && inv[n] !== '') return inv[n];
  return '';
};

const personOf = (invoice) => (field(invoice, '发票内容', '内容') || '').split('-')[0].trim();
/** 住宿票的「发票备注」里有入住人 / 房间号（"入住人：示例H 入离时间：…"）。
 *  住宿费发票的「发票内容」只有 "*生产生活服务*住宿费"，没有姓名可匹配——
 *  水单/单人住宿说明必须靠备注里的入住人、房号锚定。 */
function remarkInfo(invoice) {
  const r = String(field(invoice, '备注', '发票备注') || '').normalize('NFKC');
  const guests = [];
  const gm = r.match(/入住人\s*[:：]?\s*([^\n]*?)(?=入离时间|入住时间|离店时间|$)/);
  if (gm) for (const t of gm[1].split(/[\s、,，/]+/)) if (isName(t)) guests.push(t);
  const room = (r.match(/房间号\s*[:：]?\s*(\d{2,5})/) || [])[1] || '';
  return { guests, room };
}
const citiesOf = (invoice) => {
  const person = personOf(invoice);
  return (field(invoice, '发票内容', '内容') || '')
    .split(/[-—\s]+/)
    // 首个字段是人名；机场名（首都/白云/禄口…）也不是城市，一并排除以免误加分
    .filter((t) => /^[\u4e00-\u9fa5]{2,4}$/.test(t)
      && t !== person
      && !/支队|清华|首都|白云|禄口|虹桥|浦东|宝安|萧山|江北|天河|咸阳|长水|新郑/.test(t));
};


// ── 发票校正层 ────────────────────────────────────────────────
// 核心思路：发票是机打文字、识别几乎不出错；材料（照片/水单/截图）才容易错。
// 所以先用发票侧建立"已知值字典"（金额/日期/人名/发票号），
// 再把材料里读到的数字/姓名往字典上"吸附"，既纠错也确定归属人。

const OCR_CHAR_MAP = { O: '0', o: '0', Q: '0', I: '1', l: '1', '|': '1', S: '5', s: '5', B: '8', Z: '2', z: '2' };

/** 把 OCR 文本里的疑似金额片段归一成数字 */
function moneyCandidates(text) {
  const src = String(text);
  const out = new Map(); // value -> 是否有金额语境
  const re = /[0-9OoQIlSsBZz|]{1,8}[.,][0-9OoQIlSsBZz|]{2}/g;
  for (const m of src.matchAll(re)) {
    const raw = m[0].replace(/\s/g, '');
    const norm = raw.replace(/[OoQ]/g, '0').replace(/[Il|]/g, '1').replace(/[Ss]/g, '5').replace(/B/g, '8').replace(/Zz/g, '2').replace(/,/g, '.');
    const v = Number(norm);
    if (!Number.isFinite(v) || v <= 0 || v >= 1e6) continue;
    const ctx = src.slice(Math.max(0, m.index - 25), m.index + 25);
    const hasCtx = /金额|合计|房费|票价|实付|总额|应收|￥|¥|元|total|amount/i.test(ctx);
    const ambiguous = /[OoQIl|SsBZz]/.test(raw); // 含易混字符才算 OCR 可疑
    const prev = out.get(v) || { hasCtx: false, ambiguous: false };
    out.set(v, { hasCtx: prev.hasCtx || hasCtx, ambiguous: prev.ambiguous || ambiguous });
  }
  return [...out.entries()].map(([value, flags]) => ({ value, ...flags }));
}

/** 建立发票侧字典 */
function buildCorpus(invoices, rosterNames = []) {
  const amounts = new Set();
  const datesSet = new Set();
  const names = new Set(rosterNames); // 名单优先入字典
  const numbers = new Set();
  for (const inv of invoices) {
    const a = num(field(inv, '票面金额', '金额'));
    if (a) amounts.add(a.toFixed(2));
    const d = field(inv, '开票日期');
    if (d) datesSet.add(digits(d));
    for (const dd of dates(field(inv, '发票内容', '内容'))) datesSet.add(dd);
    const p = personOf(inv);
    if (/^[\u4e00-\u9fa5]{2,4}$/.test(p)) names.add(p);
    const no = digits(field(inv, '发票号'));
    if (no) numbers.add(no);
  }
  return { amounts: [...amounts], dates: [...datesSet], names: [...names], numbers: [...numbers] };
}

const dayDiff = (a, b) => {
  const toDate = (s) => new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`);
  return Math.abs((toDate(a) - toDate(b)) / 86400000);
};

/** 把材料文本吸附到发票字典：返回校正后的金额/日期/人名 + 纠错记录 */
function calibrate(text, corpus, primary = '') {
  const corrections = [];
  const money = [];
  for (const { value: v, hasCtx, ambiguous } of moneyCandidates(text)) {
    const s = v.toFixed(2);
    if (corpus.amounts.includes(s)) { money.push(Number(s)); continue; }
    // 只有出现在"金额/合计/房费"等语境里的数字才允许吸附，避免把 8.00 硬配成 7.00
    // 仅当数字含易混字符、且处于金额语境时才吸附，避免 8.00 被硬配成 7.00
    const near = hasCtx && ambiguous ? corpus.amounts.find((c) => Math.abs(Number(c) - v) <= 1) : null;
    if (near) {
      money.push(Number(near));
      corrections.push(`金额 ${s}→${near}（按发票校正）`);
    } else money.push(v);
  }

  // 日期不改写：入住/离店日与开票日本就不同，改写会制造假信息。
  // 只区分「精确命中」与「邻近（±7 天）」两档，交给打分做弱证据。
  const exactDates = [];
  const nearDates = [];
  for (const d of dates(text)) {
    if (corpus.dates.includes(d)) { exactDates.push(d); continue; }
    if (corpus.dates.some((c) => dayDiff(c, d) <= 7)) nearDates.push(d);
  }

  const names = [];
  const nameRe = /(?:姓名|乘车人|入住人|客人|旅客|出差人)[^\u4e00-\u9fa5]{0,6}([\u4e00-\u9fa5]{2,4})/g;
  // PaddleOCR 文本优先（姓名准确率高），再扫全文
  const nameSources = [primary, text].filter(Boolean);
  for (const src of nameSources) for (const m of String(src).matchAll(nameRe)) {
    const cand = m[1];
    if (!isName(cand)) continue; // 排除"姓名""金额"这类表头词被当成人名
    const snapped = snapName(cand, corpus.names); // 同长度 1 字之差视为 OCR 错字（千/干）
    if (snapped) {
      names.push(snapped.name);
      if (snapped.corrected) corrections.push(`姓名 ${cand}→${snapped.name}（按名单校正）`);
    } else names.push(cand);
  }
  // 姓名优选：命中发票字典 > 出现次数最多 > 出现顺序
  const nameCount = new Map();
  for (const n of names) nameCount.set(n, (nameCount.get(n) || 0) + 1);
  const inCorpus = names.find((n) => corpus.names.includes(n));
  const bestName = inCorpus
    || [...nameCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    || '';

  return {
    money: [...new Set(money)], exactDates: [...new Set(exactDates)], nearDates: [...new Set(nearDates)],
    names: [...new Set(names)], bestName, corrections,
  };
}

/** 给单张发票打分。allowRemark=false 时不用住宿票备注（避免「入住人」把支付凭证抢到住宿票上）。 */
function scoreInvoice(invoice, hay, cal, { allowRemark = false } = {}) {
  let score = 0;
  const hits = [];

  const invNo = digits(invoice['发票号']);
  if (invNo.length >= 8 && digits(hay).includes(invNo)) { score += 100; hits.push('发票号'); }

  const amount = num(field(invoice, '票面金额', '金额'));
  if (amount != null) {
    // 优先用"按发票校正过"的金额（OCR 把 346.41 读成 346.4l 也能对上）
    const calibrated = (cal?.money || []).some((m) => Math.abs(m - amount) < 0.005);
    const rawHit = new RegExp(amount.toFixed(2).replace('.', '\\.')).test(hay.replace(/,/g, ''));
    if (calibrated || rawHit) { score += 45; hits.push(`金额${amount}`); }
  }

  const d = field(invoice, '开票日期');
  if (d && (digits(hay).includes(d) || (cal?.exactDates || []).includes(d))) {
    score += 25; hits.push('日期');
  } else if (d && (cal?.nearDates || []).length) {
    score += 10; hits.push('日期邻近');
  }

  const person = personOf(invoice);
  if (person.length >= 2 && (hay.includes(person) || (cal?.names || []).includes(person))) {
    score += 35; hits.push(`姓名${person}`);
  }

  // 住宿票：用发票备注的入住人 / 房间号 锚定（票面内容不含姓名）。
  // 只给住宿类材料（水单/住宿说明等）用：支付凭证里也出现人名，会被错误抢到住宿票。
  if (allowRemark) {
    const ri = remarkInfo(invoice);
    if (ri.guests.length) {
      const hitGuest = ri.guests.find((g) => hay.includes(g) || (cal?.names || []).includes(g));
      if (hitGuest) { score += 55; hits.push(`入住人${hitGuest}`); }
    }
    if (ri.room && digits(hay).includes(ri.room)) { score += 30; hits.push(`房号${ri.room}`); }
  }

  const issuerRaw = String(field(invoice, '开票方名称', '开票方')).replace(/有限责任公司|有限公司|公司/g, '').slice(0, 6);
  // 购买方固定是"清华大学"，出现在每张票上，不能当区分线索
  const issuer = /^(清华|清华大学|清华大学.*)$/.test(issuerRaw) ? '' : issuerRaw;
  if (issuer.length >= 2 && hay.includes(issuer)) { score += 15; hits.push(`开票方${issuer}`); }

  for (const city of citiesOf(invoice)) {
    if (hay.includes(city)) { score += 10; hits.push(`地点${city}`); break; }
  }
  return { score, hits };
}

/** 分类：命中第一条规则；都没命中时按文件类型兜底 */
function classify(hay, name = '') {
  // 文件名带「说明」的文书归「其他」：正文常提到住宿/酒店，不能被水单规则抢走
  // （如「关于…自行承担住宿费用…的说明」「关于…住宿费用超标准报销的情况说明」）
  if (/说明/.test(name)) return { category: '其他', why: '情况说明' };
  for (const r of CATEGORY_RULES) {
    if (r.re.test(hay)) return { category: r.category, why: r.why };
  }
  return { category: '其他', why: '无关键词，默认其他' };
}

/** 分析单个文件 */
export function analyzeFile(file, invoices, corpus = buildCorpus(invoices), dirOwner = '') {
  const name = basename(file);
  const raw = extractCached(file);   // 命中缓存则跳过 OCR
  // 全角数字（２６１１９…）在电子发票里很常见，不归一化会导致发票号/金额全都对不上
  const text = raw.text.normalize('NFKC');
  const primary = (raw.primary || '').normalize('NFKC');
  const { level, reason } = raw;
  const hay = `${name.normalize('NFKC')}\n${text}`;
  const { category, why } = classify(hay, name);
  const cal = calibrate(hay, corpus, primary || '');

  // 发票源文件不是佐证材料：含发票号码/价税合计/铁路电子客票等特征 → 标记跳过
  const looksInvoice = /发票号码|电子发票|铁路电子客票|价税合计|发票监制/.test(text)
    && /\d{8,}/.test(text);
  if (looksInvoice) {
    const no = (text.match(/发票号码[:：]?\s*(\d{15,25})/) || [])[1] || '';
    return {
      file, category: '发票源文件', invoice: no ? { 发票号: no } : null, invoiceNoRaw: no,
      confidence: '无', person: cal.bestName || '', skip: true,
      why: `这是发票本身（${level}）${no ? `，票号 ${no}` : ''}；应走 upload-invoice.mjs 上传入库`,
    };
  }

  // 住宿类材料才用备注：泛泛的「说明」不能吃这个信号（行程闭环说明会被错拉去住宿票）
  const allowRemark = /水单|流水|住宿|房号|房间|酒店|宾馆|入住|退房|账单|结账/i.test(name) || category === '明细清单';
  const scored = invoices
    .map((inv) => ({ inv, ...scoreInvoice(inv, hay, cal, { allowRemark }) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  const second = scored[1];
  const evidence = best ? best.hits.join('+') : '无';
  const fixNote = cal.corrections.length ? `；${cal.corrections.join('、')}` : '';

  const tag = level ? `（OCR ${level}）` : '';
  if (best && best.score >= 70 && (!second || best.score - second.score >= 20)) {
    return { file, category, invoice: best.inv, confidence: '高', person: cal.bestName || '', why: `${why}；${evidence}${tag}${fixNote}` };
  }
  if (best && best.score >= 40 && (!second || best.score - second.score >= 15)) {
    return { file, category, invoice: best.inv, confidence: '中', person: cal.bestName || '', why: `${why}；${evidence}${tag}${fixNote}` };
  }
  if (best && best.score >= 20) {
    return {
      file, category, invoice: null, confidence: '低',
      person: cal.bestName || '',
      why: `${why}；线索${evidence}${tag}${fixNote}，候选：${scored.slice(0, 3).map((s) => s.inv['发票号']).join(' / ')}`,
      candidates: scored.slice(0, 3).map((s) => s.inv['发票号']),
    };
  }
  const textInfo = text.trim()
    ? `已提取 ${text.trim().length} 字文本${tag}，但未匹配到票夹中的发票（可能尚未上传或未被授权）`
    : `未提取到文本${reason ? `（${reason}）` : ''}`;
  return { file, category, invoice: null, confidence: '无', person: cal.bestName || '', why: `${why}；${textInfo}` };
}

/** 识别材料目录结构：目录名本身是否已表达发票归属
 *  @returns {{mode: 'by-invoice'|'by-person'|'by-content'|'flat', dirs: Array<{dir: string, dirName: string, owner: string|null, basis: string}>}}
 */
export function detectStructure(materialsDir, invoices, rosterNames = []) {
  const files = walk(materialsDir);
  const dirs = [...new Set(files.map((f) => f.slice(0, f.lastIndexOf('/'))))];
  let dirsWithInvoiceNo = 0;
  let dirsWithOwner = 0;
  const detail = dirs.map((dir) => {
    const dirName = basename(dir);
    // 目录名可能带序号（1.示例N / 2、示例O）→ 归一到名单里的姓名
    const rn = rosterNames.includes(dirName) ? dirName
      : rosterNames.find((n) => dirName.replace(/^\s*\d+\s*[.．、_\-\s]\s*/, '') === n);
    if (rn) {
      dirsWithOwner++;
      return { dir: dirName, owner: `人员:${rn}`, basis: '目录名=名单人员' };
    }
    // 目录名直接含发票号最可靠
    const hitNo = invoices.find((inv) => digits(inv['发票号']).length >= 8 && digits(dirName).includes(digits(inv['发票号'])));
    if (hitNo) { dirsWithInvoiceNo++; dirsWithOwner++; return { dir: dirName, owner: hitNo['发票号'], basis: '目录名=发票号' }; }
    const byDirName = invoices
      .map((inv) => ({ inv, ...scoreInvoice(inv, dirName, '') }))
      .sort((a, b) => b.score - a.score)[0];
    if (byDirName && byDirName.score >= 35) {
      dirsWithOwner++;
      return { dir: dirName, owner: byDirName.inv['发票号'], basis: `目录名线索(${byDirName.hits.join('+')})` };
    }
    return { dir: dirName, owner: null, basis: '目录名无信息' };
  });

  const mode = dirs.length === 1
    ? 'flat'
    : dirsWithInvoiceNo === dirs.length ? 'by-invoice'
      : dirsWithOwner >= Math.ceil(dirs.length / 2) ? 'by-person'
        : 'by-content';
  return { mode, dirs: detail, fileCount: files.length };
}

/** 生成清单 CSV */
export function buildManifest({ materialsDir, invoicesFile, outFile, rosterNames = [] }) {
  const invoices = JSON.parse(readFileSync(invoicesFile, 'utf8'));
  const corpus = buildCorpus(invoices, rosterNames);
  // 排除自身输出（清单就写在材料目录里时，别把清单当材料）
  const selfOut = resolve(outFile);
  const prevOut = resolve(materialsDir, '投送清单.csv');
  // 排除自身输出：按路径 + 按内容特征（首行是清单表头），避免把上次的清单当材料
  const isManifest = (f) => {
    if (!/\.csv$/i.test(f)) return false;
    try { return readFileSync(f, 'utf8').slice(0, 40).includes('文件,发票号'); } catch { return false; }
  };
  const files = walk(materialsDir)
    .filter((f) => resolve(f) !== selfOut && resolve(f) !== prevOut && !isManifest(f));
  const structure = detectStructure(materialsDir, invoices, rosterNames);
  const rosterSet = new Set(rosterNames);
  const results = files.map((f) => {
    // 目录名就是名单里的人 → 直接作为该文件归属提示（按人分目录的现实结构）
    const dirName = basename(f.slice(0, f.lastIndexOf('/')));
    const normDir = dirName.replace(/^\s*\d+\s*[.．、_\-\s]\s*/, '');
    const dirOwner = rosterSet.has(dirName) ? dirName : (rosterSet.has(normDir) ? normDir : '');
    const r = analyzeFile(f, invoices, corpus, dirOwner);
    r.dirOwner = dirOwner;
    if (dirOwner && r.why && !r.why.includes('目录名')) r.why += `；目录归属${dirOwner}`;
    return r;
  });

  // 目录名已表达归属时，直接采用（不改动用户的文件与目录）
  const dirOwner = new Map(structure.dirs.map((d) => [d.dir, d]));
  for (const r of results) {
    const dirName = basename(r.file.slice(0, r.file.lastIndexOf('/')));
    const d = dirOwner.get(dirName);
    if (!d || !d.owner) continue;
    // 发票源文件的票号来自 PDF 本身，不能被目录级归属（“按人认领”）改写
    if (r.skip || r.category === '发票源文件') continue;
    if (r.invoice && r.confidence === '高') continue; // 文件级已确定，尊重它
    const inv = invoices.find((i) => i['发票号'] === d.owner);
    if (!inv) continue;
    r.invoice = inv;
    r.confidence = d.basis === '目录名=发票号' ? '高' : '中';
    r.why += `；${d.basis}`;
  }

  // 同目录归一：目录里只有一张票被明确命中时，其余无主文件归给它
  const byDir = new Map();
  for (const r of results) {
    const dir = r.file.slice(0, r.file.lastIndexOf('/'));
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(r);
  }
  // 同目录唯一发票锚定：目录里恰好只有一张发票源文件（且带票号）时，
  // 该目录下的水单/结账单/说明默认挂到这张发票。
  // 覆盖住宿开票的几种形态：整队一张 / 按房间一张 / 按人一张（发票与结账单同目录即锚定）。
  for (const [, items] of byDir) {
    const invRows = items.filter((r) => r.skip && r.invoice && r.invoice['发票号']);
    if (invRows.length !== 1) continue;
    const anchor = invRows[0].invoice;
    for (const r of items) {
      if (r.skip) continue;
      if (r.confidence === '高') continue;
      r.invoice = anchor;
      r.confidence = '中';
      r.why += '；同目录唯一发票锚定';
    }
  }
  for (const [, items] of byDir) {
    // 发票源文件不参与"同目录归一"（它不是材料，不该被归到某张票上）
    // 同目录有多张发票（例：5 张住宿票都放在 2-住宿费/）时不得归一：
    // 否则会把其余无主材料全拖给「碰巧中了一张」的那张票。
    if (items.filter((r) => r.skip && r.invoice).length > 1) continue;
    const candidates = items.filter((r) => !r.skip);
    const owners = [...new Set(candidates.filter((r) => r.invoice).map((r) => r.invoice['发票号']))];
    if (owners.length !== 1) continue;
    const owner = candidates.find((r) => r.invoice).invoice;
    for (const r of candidates) {
      if (r.invoice) continue;
      r.invoice = owner;
      r.confidence = '低';
      r.why += '；同目录归一';
    }
  }

  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['文件,发票号,归属,分类,置信度,依据,确认'];
  for (const r of results) {
    // 归属人：优先取发票内容里的人名，其次取材料 OCR 出的姓名
    const invPerson = r.invoice ? personOf(r.invoice) : '';
    // 归属只认"名单里的名字"或"发票内容里的人名"；OCR 猜出来的词（运输服务/保险费/签名…）一律不写
    const candidates = [invPerson, r.person, r.dirOwner];
    const owner = rosterSet.size
      ? (candidates.find((n) => rosterSet.has(n)) || (isName(invPerson) ? invPerson : ''))
      : (isName(invPerson) ? invPerson : (isName(r.person) ? r.person : ''));
    r.owner = owner;
    const auto = r.invoice && r.confidence === '高' ? 'Y' : 'N';
    lines.push([
      // 相对路径以清单所在目录为基准，dispatch 才能直接解析
      esc(relative(dirname(outFile), r.file)),
      r.invoice ? r.invoice['发票号'] : '',
      owner,
      r.category,
      r.confidence,
      esc(r.why),
      auto,
    ].join(','));
  }
  writeFileSync(outFile, lines.join('\n') + '\n');
  saveCache();

  const stats = results.reduce((acc, r) => { acc[r.confidence] = (acc[r.confidence] || 0) + 1; return acc; }, {});
  return { total: files.length, stats, results };
}
