// 校验：发票 PDF 内容 vs 票夹明细（发票详情 + 清单信息）
// 用法：node check-invoice.mjs <PDF> [--headless]
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv, loginAndGotoWallet } from './lib/upload.mjs';
import { parseInvoicePdf, validateInvoiceHead } from './lib/invoice-pdf.mjs';

loadEnv();
const file = process.argv[2];
if (!file || !existsSync(file)) { console.error('用法: node check-invoice.mjs <PDF>'); process.exit(1); }
const headed = !process.argv.includes('--headless');
let pdf;
try {
  pdf = parseInvoicePdf(resolve(file));
} catch (err) {
  console.error(`\n✗ ${err.message}`);
  console.error('  装好缺失工具后重跑本命令即可；不确定装哪个就运行 node setup.mjs 看清单。');
  process.exit(1);
}
const brief = pdf.kind === 'train'
  ? { 票种: '铁路电子客票', 发票号: pdf.invoiceNo, 乘车日期: pdf.date, 时间: pdf.time,
      车次: pdf.train, 区间: `${pdf.from || '?'} → ${pdf.to || '?'}`, 席别: pdf.seat,
      票价: pdf.amount, 乘车人: pdf.name }
  : { 票种: '电子发票', 发票号: pdf.invoiceNo, 开票日期: pdf.issueDate, 销售方: pdf.seller,
      金额: pdf.total, 项目: pdf.item, 入离日期: pdf.stay, 订单姓名: pdf.guest,
      购买方税号: pdf.buyerTaxId };
console.log('PDF 解析：', JSON.stringify(brief, null, 1));

// 抬头/税号不合格就没有比对必要
{
  const head = validateInvoiceHead(pdf);
  if (!head.ok) {
    console.error('\n✗ 票面信息不合格（报销会被打回）：');
    for (const i of head.issues) console.error('  -', i);
    process.exit(2);
  }
  console.log('✓ 抬头与纳税人识别号正确');
}

const b = await chromium.launch({ channel: 'chrome', headless: false /* 强制有头 */ });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
try {
  await loginAndGotoWallet(p);
  await p.locator('.el-table__fixed-right tr', { hasText: pdf.invoiceNo })
    .locator('span:visible', { hasText: '明细及附件' }).first().click();
  await p.waitForTimeout(2500);

  const actual = await p.evaluate(() => {
    const drawer = document.querySelector('.drawer-body');
    const tables = [...drawer.querySelectorAll('table')];
    const detail = tables.find((t) => (t.textContent || '').includes('发票金额'));
    const travelBody = tables.find((t) => t.className.includes('el-table__body')
      && (t.textContent || '').includes('2026') || false);
    // 发票详情：从抽屉文本里按键取值（DOM 表格被拆成 header/body，直接读文本更稳）
    const text = (drawer.innerText || '').replace(/\s+/g, ' ');
    const pick = (label) => {
      const m = text.match(new RegExp(`${label}\\s*([^\\s]*)`));
      return m ? m[1] : '';
    };
    const kv = {
      发票号: pick('发票号'),
      发票金额: pick('发票金额'),
      发票内容: pick('发票内容'),
      开票方名称: (text.match(/开票方名称\s*([^\s]*)/) || [])[1] || '',
    };
    let travel = {};
    const bodyTables = tables.filter((t) => t.className.includes('el-table__body'));
    for (const t of bodyTables) {
      const tds = [...t.querySelectorAll('tr td')];
      if (tds.length >= 12) {
        const vals = tds.map((td) => {
          const v = [...td.querySelectorAll('input')].map((i) => i.value).filter(Boolean);
          return v.length ? v.join('/') : (td.textContent || '').trim();
        });
        travel = {
          出差人姓名: vals[1], 出发日期: vals[2], 出发时间: vals[3], 出发地: vals[4], 到达地: vals[5],
          舱位等级: vals[6], 金额: vals[7], 证件编号: vals[8], 开票单位: vals[9],
          到达日期: vals[10], 到达时间: vals[11],
        };
        break;
      }
    }
    // 清单信息完整性：按表头逐列取值，空值列出来（住宿/差旅表结构不同，用表头自适应）
    let checklist = { exists: false, heads: [], values: {}, empty: [], requiredEmpty: [] };
    const anyHead = tables.filter((t) => t.className.includes('el-table__header'))
      .map((t) => [...t.querySelectorAll('th')].map((th) => (th.textContent || '').trim()));
    for (const heads of anyHead) {
      if (!heads.some((h) => /姓名|酒店|出发|入住/.test(h))) continue;
      checklist.exists = true;
      checklist.heads = heads.filter(Boolean);
      const body = tables.find((t) => t.className.includes('el-table__body')
        && t.querySelectorAll('td').length >= checklist.heads.length - 1);
      const tds = body ? [...body.querySelectorAll('tr')[0].querySelectorAll('td')] : [];
      const vals = tds.map((td) => {
        const v = [...td.querySelectorAll('input')].map((i) => i.value).filter(Boolean);
        return v.length ? v.join('/') : (td.textContent || '').trim();
      });
      checklist.heads.forEach((h, i) => {
        if (/^添加$/.test(h)) return; // 最后一列是按钮
        const key = h.replace(/^\*\s*/, '');
        const val = String(vals[i + 1] ?? '').trim(); // vals[0] 是序号列
        checklist.values[key] = val;
        if (!val) { checklist.empty.push(key); if (h.startsWith('*')) checklist.requiredEmpty.push(key); }
      });
      break;
    }
    return { kv, travel, checklist };
  });

  const normTime = (s) => {
    const nums = (s || '').match(/\d{1,2}/g) || [];
    return nums.length >= 2 ? `${nums[0].padStart(2, '0')}:${nums[1].padStart(2, '0')}` : (s || '');
  };
  const normPlace = (s) => (s || '').replace(/市$/, '').replace(/站$/, '').replace(/(东|南|西|北)$/, '');
  const eq = (a, b) => {
    const x = (a || '').toString().trim();
    const y = (b || '').toString().trim();
    if (!x || !y) return false;
    return y.includes(x) || x.includes(y);
  };

  const isTrain = pdf.kind === 'train';
  // core：金额/时间/日期/发票号，错一个就必须处理
  // minor：姓名/舱位/地点/开票方，属识别与显示问题，只提示不阻塞
  const rows = isTrain ? [
    ['发票号', pdf.invoiceNo, actual.kv['发票号'], eq, 'core'],
    ['票面金额', pdf.amount, actual.kv['发票金额'], eq, 'core'],
    ['出发日期', pdf.date, actual.travel['出发日期'], (a, b) => a === b, 'core'],
    ['出发时间', pdf.time, normTime(actual.travel['出发时间']), (a, b) => a === b, 'core'],
    ['金额(明细)', pdf.amount, actual.travel['金额'], eq, 'core'],
    ['出发地', normPlace(pdf.from), normPlace(actual.travel['出发地']), (a, b) => !!a && !!b && (b.includes(a) || a.includes(b)), 'minor'],
    ['到达地', normPlace(pdf.to), normPlace(actual.travel['到达地']), (a, b) => !!a && !!b && (b.includes(a) || a.includes(b)), 'minor'],
    ['出差人姓名', pdf.name, actual.travel['出差人姓名'], eq, 'minor'],
    ['舱位等级', pdf.seat, actual.travel['舱位等级'], eq, 'minor'],
  ] : [
    ['发票号', pdf.invoiceNo, actual.kv['发票号'], eq, 'core'],
    ['票面金额', pdf.total, actual.kv['发票金额'], eq, 'core'],
    ['开票方名称', (pdf.seller || '').slice(0, 6), actual.kv['开票方名称'], eq, 'minor'],
    ['发票内容', pdf.item, actual.kv['发票内容'], eq, 'minor'],
  ];

  let bad = 0;
  const warns = [];
  console.log(`\n${'字段'.padEnd(12)}${'PDF'.padEnd(22)}系统`);
  for (const [k, exp, act, cmp, level] of rows) {
    const e = (exp || '').toString().trim();
    const a = (act || '').toString().trim();
    const ok = cmp(e, a);
    if (!ok) { if (level === 'core') bad++; else warns.push(k); }
    console.log(`${ok ? '✓' : level === 'core' ? '✗' : '!'} ${k.padEnd(10)} ${e.padEnd(20)} ${a || '(空)'}`);
  }
  if (warns.length) console.log(`\n提示（不影响报销，仅识别/显示问题）：${warns.join('、')}`);
  const coreNames = isTrain ? '发票号/金额/日期/时间' : '发票号/金额';
  // 清单信息完整性（网页识别产物；发票无备注/无明细时这里会空）
  const cl = actual.checklist;
  if (!cl.exists) {
    console.log('\n清单信息：该票种无清单表（如普通发票/游泳/车费），无需填写');
  } else {
    console.log(`\n清单信息（${cl.heads.length} 列）：`);
    const show = Object.entries(cl.values).filter(([k]) => k).slice(0, 12);
    console.log('  ' + show.map(([k, v]) => `${k}=${v || '空'}`).join(' | '));
    if (cl.empty.length) {
      console.log(`  ⚠ 空字段：${cl.empty.join('、')}`);
      if (cl.requiredEmpty.length) { bad++; console.log(`  ✗ 必填为空：${cl.requiredEmpty.join('、')}`); }
    } else console.log('  ✓ 清单字段齐全');
  }

  // 用本地 OCR/解析结果给出"建议补录值"：系统没识别出来的字段，这里直接告诉人该填什么
  const suggests = [];
  if (cl.exists) {
    const v = cl.values;
    if (pdf.kind === 'train') {
      if (!v['舱位等级'] && pdf.seat) suggests.push(['舱位等级', pdf.seat]);
      if (!v['开票单位']) suggests.push(['开票单位', '中国铁路（按票面）']);
      if (!v['出差人姓名'] && pdf.name) suggests.push(['出差人姓名', pdf.name]);
    } else {
      if (!v['出差人姓名'] && pdf.guest) suggests.push(['出差人姓名', pdf.guest]);
      if (!v['酒店名称'] && pdf.seller) suggests.push(['酒店名称', pdf.seller]);
      if (!v['入离店日期'] && pdf.stay) suggests.push(['入离店日期', pdf.stay]);
      if (!v['住宿单价'] && pdf.total) suggests.push(['住宿单价', pdf.total]);
      // 房型按标准类别填（大床房/双床房…），不要写"心怡大床房"这种营销名
      if (!v['房型'] && pdf.roomTypeStd) suggests.push(['房型', pdf.roomTypeStd]);
    }
  }
  if (cl.exists && cl.values['房型'] && pdf.roomTypeStd && cl.values['房型'] !== pdf.roomTypeStd) {
    console.log(`  · 房型当前为「${cl.values['房型']}」，标准类别应为「${pdf.roomTypeStd}」`);
  }

  if (suggests.length) {
    console.log('\n建议补录（来自本地解析，人工确认后填入）：');
    for (const [k, val] of suggests) console.log(`  ${k} = ${val}`);
  }

  // --fill：把建议值写回网页并保存（住宿票可持久，铁路票系统不接受）
  if (process.argv.includes('--fill') && suggests.length) {
    if (pdf.kind === 'train') {
      console.log('\n⚠ 铁路票的清单字段保存不持久（系统限制），跳过自动补录，请手工核对');
    } else {
      console.log('\n自动补录：');
      const travel = p.locator('.drawer-body .el-table').filter({ hasText: '酒店名称' }).last();
      for (const [k, val] of suggests) {
        // 列号：表头去掉首列空位后与 td 索引天然对应
        const idx = await p.evaluate((key) => {
          const t = [...document.querySelectorAll('.drawer-body .el-table')]
            .find((x) => (x.textContent || '').includes('酒店名称'));
          if (!t) return -1;
          const heads = [...t.querySelectorAll('.el-table__header th')].map((th) => (th.textContent || '').trim());
          return heads.findIndex((h) => h.replace(/^\*\s*/, '') === key);
        }, k);
        if (idx < 0) { console.log(`  ${k}：找不到该列`); continue; }
        // 必须用真实键盘输入：该组件不响应 JS 赋值，只有 input 事件才更新 v-model
        const cell = travel.locator('.el-table__body tr').first().locator('td').nth(idx).locator('input').first();
        if (!(await cell.count())) { console.log(`  ${k}：该列不是输入框`); continue; }
        await cell.click({ force: true });
        await cell.fill('');
        await cell.type(String(val), { delay: 50 });
        await p.waitForTimeout(400);
        console.log(`  ${k} ← ${val}：${await cell.inputValue()}`);
      }
      const saveBtn = p.getByRole('button', { name: '保存', exact: true }).filter({ visible: true }).first();
      if (await saveBtn.count()) {
        await saveBtn.click();
        await new Promise((r) => setTimeout(r, 2500));
        console.log('  已点保存（重开抽屉可复核）');
      }
    }
  }

  console.log(`\n${bad === 0 ? `关键字段全部一致（${coreNames}）` : `${bad} 个关键字段不一致，需处理`}`);
  await p.screenshot({ path: 'check-result.png', fullPage: true });
  process.exitCode = bad ? 2 : 0;
} finally {
  if (headed) await new Promise((r) => setTimeout(r, 1500));
  await b.close();
}
