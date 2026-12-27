// 花名册：优先用外部名单，没有就从发票内容自动重建
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { extractCached } from './cache.mjs';
import {execute as execFileSync} from './external.mjs';

// 表头/机构等非人名词，避免把"姓名""支队名称"当成人
const NOT_A_NAME = /^(姓名|学号|电话|序号|备注|金额|车票|车费|应报|支队|单位|部门|学院|书院|大学|清华|北京|上海|南京|深圳|广州|成都|日期|项目|合计|发票|税号|游泳|场地费|住宿费|保险费|会议费|租赁费|印刷费|统计表|人数|目的地|交通|住宿|保险|预算额|预决算|差额|实践|入住|退房)/;
// 费用类词也常是 2-4 个汉字，必须排除，否则"住宿费用"会被当人名
const NOT_A_NAME_TAIL = /(费用|金额|说明|标准|汇总|明细|清单|单价|天数|人数|合计)$/;

export const isName = (s) => {
  const v = String(s || '').trim();
  return /^[\u4e00-\u9fa5]{2,4}$/.test(v) && !NOT_A_NAME.test(v) && !NOT_A_NAME_TAIL.test(v);
};

/** 读 xlsx：交给 python + openpyxl（bundled 环境自带） */
function xlsxCells(file) {
  const code = `
import sys, json
import openpyxl
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
named = []; allcells = []
for ws in wb.worksheets:
    rows = list(ws.iter_rows(values_only=True))
    for i, row in enumerate(rows):
        for j, c in enumerate(row):
            if isinstance(c, str):
                allcells.append(c.strip())
                if c.strip() in ('姓名', '学生姓名'):
                    for r2 in rows[i + 1:]:
                        v = r2[j] if j < len(r2) else None
                        if isinstance(v, str) and v.strip():
                            named.append(v.strip())
out = named if named else allcells
print(json.dumps(out, ensure_ascii=False))
`;
  for (const py of ['python3']) {
    try {
      const raw = execFileSync(py, ['-c', code, file], { encoding: 'utf8', timeout: 120_000 });
      return JSON.parse(raw);
    } catch { /* 换下一个解释器 */ }
  }
  return [];
}

/** 加载外部名单：xlsx / csv / txt */
export function loadRoster(file) {
  if (!file) return { names: [], source: '' };
  if (!existsSync(file)) throw new Error(`名单文件不存在：${file}`);
  const ext = extname(file).toLowerCase();
  let tokens = [];
  if (ext === '.xlsx' || ext === '.xlsm') tokens = xlsxCells(file);
  else tokens = readFileSync(file, 'utf8').split(/[\n,，\t;；]+/);

  const names = [...new Set(tokens.map((t) => t.trim()).filter(isName))];
  return { names, source: file };
}

/** 没有名单时：从发票内容（"流转人甲-南京…"）重建 */
export function rosterFromInvoices(invoices) {
  const names = new Set();
  for (const inv of invoices) {
    const content = String(inv['发票内容'] || inv['内容'] || '');
    // 只有"人名-行程…"这种结构的发票内容才含人名；"游泳""车费"这类纯项目名不算
    if (!content.includes('-')) continue;
    const head = content.split('-')[0].trim();
    if (isName(head)) names.add(head);
  }
  return { names: [...names], source: '发票内容自动重建' };
}

/** 把 OCR 出的姓名吸附到名单（同长度、1 字之差视为 OCR 错字） */
export function snapName(candidate, names) {
  const v = String(candidate || '').trim();
  if (!v) return null;
  if (names.includes(v)) return { name: v, corrected: false };
  const near = names.find((n) => n.length === v.length && [...n].filter((ch, i) => ch !== v[i]).length <= 1);
  return near ? { name: near, corrected: true } : null;
}


/** 无名单兜底：从「1.成员乙」「2、张尧」这种带序号的目录名里提人名 */
export function rosterFromDirs(materialsDir) {
  const names = new Set();
  const walk = (dir) => {
    let ents = [];
    try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory()) continue;
      const m = e.name.match(/^\s*\d+\s*[.．、]\s*([\u4e00-\u9fa5]{2,4})\s*$/);
      if (m && isName(m[1])) names.add(m[1]);
      walk(join(dir, e.name));
    }
  };
  walk(materialsDir);
  return [...names];
}


/** 第三路证据：文件名前缀（「成员乙-飞机-…」「方罗婕-关于…说明.docx」）。排除 清华大学 等非人名词（isName） */
export function rosterFromFileNames(materialsDir) {
  const names = new Set();
  const walk = (dir) => {
    let ents = [];
    try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isDirectory()) { walk(join(dir, e.name)); continue; }
      const m = e.name.match(/^([\u4e00-\u9fa5]{2,4})[\-_－—\s]/);
      if (m && isName(m[1])) names.add(m[1]);
    }
  };
  walk(materialsDir);
  return [...names];
}


/** 第四路（弱证据）：材料文本（水单/说明 OCR）。返回 {names（仅强句式：本人/姓名+学号）, blob（全文，用于确认已知候选）} */
export function materialTextEvidence(materialsDir) {
  const names = new Set(); const blobs = [];
  const walk = (dir) => {
    let ents = []; try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.(docx?|pdf|jpe?g|png)$/i.test(e.name)) continue;
      try {
        const t = extractCached(p).text;
        blobs.push(t);
        for (const m of t.matchAll(/(?:本人|姓名)[\s:：]{0,3}([\u4e00-\u9fa5]{2,4})/g)) if (isName(m[1])) names.add(m[1]);
      } catch { /* 单文件失败忽略 */ }
    }
  };
  walk(materialsDir);
  return { names: [...names], blob: blobs.join('\n') };
}
