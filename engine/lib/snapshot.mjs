// 票夹快照：读取当前页面的票据列表，写 invoices.json / invoices.csv / 待补材料.csv
// 独立成模块，供 scan-invoices 与 upload-batch 复用（上传后直接在同一浏览器里盘点，省一次登录）
import { writeFileSync, existsSync, readFileSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { listAllInvoices } from './upload.mjs';
import { STATE_DIR } from './paths.mjs';

const money = (s) => Number(String(s || '').replace(/[^\d.]/g, '')) || 0;
const attachCount = (op) => Number((/明细及附件\s*(\d+)/.exec(op || '') || [])[1] || 0);

export function mapRows(rows) {
  return rows.map((r) => {
    const authFrom = (r['授权人'] || '').trim();
    const authTo = (r['被授权人'] || '').trim();
    const fromOther = authFrom && !/未被授权|未授权|^$/.test(authFrom);
    return {
      发票号: r['发票号'], 开票日期: r['开票日期'], 开票方: r['开票方名称'], 内容: r['发票内容'],
      // 发票备注里有住宿票的「入住人 / 房间号 / 入离时间」——住宿类佐证材料只能靠它匹配；
      // 以前没抓这个字段，导致水单/单人住宿说明的置信度全是「低」。
      备注: String(r['发票备注'] || '').replace(/\s+/g, ' ').trim(),
      金额: money(r['票面金额']), 类型: r['发票类型'] || '', 经手人: r['经手人'] || '',
      授权人: authFrom, 被授权人: authTo,
      来源: fromOther ? `同学授权（${authFrom}）` : '本人',
      状态: r['发票状态'] || '', 附件数: attachCount(r['操作']),
    };
  });
}

export async function snapshot(page, { quiet = false } = {}) {
  const invoices = mapRows(await listAllInvoices(page));
  const dir = STATE_DIR;
  const jsonPath = resolve(dir, 'invoices.json');
  let added = [];
  if (existsSync(jsonPath)) {
    const prev = JSON.parse(readFileSync(jsonPath, 'utf8'));
    const prevNos = new Set(prev.map((i) => String(i.发票号).replace(/\s/g, '')));
    added = invoices.filter((i) => !prevNos.has(String(i.发票号).replace(/\s/g, '')));
    copyFileSync(jsonPath, resolve(dir, 'invoices.prev.json'));
  }
  writeFileSync(jsonPath, JSON.stringify(invoices, null, 2));

  const header = '发票号,开票日期,开票方,内容,备注,金额,类型,经手人,授权人,被授权人,来源,状态,附件数';
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const line = (i) => [i.发票号, i.开票日期, i.开票方, i.内容, i.备注 || '', i.金额, i.类型, i.经手人, i.授权人, i.被授权人, i.来源, i.状态, i.附件数].map(esc).join(',');
  writeFileSync(resolve(dir, 'invoices.csv'), [header, ...invoices.map(line)].join('\n') + '\n');

  const noAttach = invoices.filter((i) => i.附件数 === 0);
  writeFileSync(resolve(dir, '待补材料.csv'), [header, ...noAttach.map(line)].join('\n') + '\n');

  if (!quiet) {
    const total = invoices.reduce((s, i) => s + i.金额, 0);
    const others = invoices.filter((i) => i.来源 !== '本人');
    console.log(`\n共 ${invoices.length} 张，合计 ¥${total.toFixed(2)}`);
    console.log(`  本人票 ${invoices.length - others.length} 张 ¥${invoices.filter((i) => i.来源 === '本人').reduce((s, i) => s + i.金额, 0).toFixed(2)}`);
    console.log(`  同学授权票 ${others.length} 张 ¥${others.reduce((s, i) => s + i.金额, 0).toFixed(2)}`);
    console.log(`无附件（待补材料）: ${noAttach.length} 张`);
    if (added.length) {
      console.log(`\n★ 相比上次新增 ${added.length} 张：`);
      for (const i of added) console.log(`   + ${i.发票号}  ¥${i.金额.toFixed(2)}  ${(i.内容 || '').slice(0, 30)}`);
    } else {
      console.log('\n（与上次扫描相比无新增）');
    }
    console.log('已写出 invoices.json / invoices.prev.json / invoices.csv / 待补材料.csv');
  }
  return { invoices, added, noAttach };
}
