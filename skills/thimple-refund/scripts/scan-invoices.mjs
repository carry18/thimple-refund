// 盘点票夹：列出当前账号可见的全部票据，输出 JSON + CSV + 终端摘要
// 用法：node scan-invoices.mjs [--headless 已忽略，强制有头] [--tab 待报销|报销中已完成]
import { chromium } from 'playwright';
import { loadEnv, loginAndGotoWallet } from './lib/upload.mjs';
import { snapshot } from './lib/snapshot.mjs';

loadEnv();
const tabArg = process.argv.includes('--tab') ? process.argv[process.argv.indexOf('--tab') + 1] : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const b = await chromium.launch({ channel: 'chrome', headless: false /* 强制有头 */ });
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
try {
  await loginAndGotoWallet(p);
  if (tabArg && tabArg.includes('报销中')) {
    await p.getByText('报销中', { exact: false }).first().click().catch(() => {});
    await sleep(2500);
  }
  const { invoices } = await snapshot(p);
  console.log('\n发票号'.padEnd(24) + '日期'.padEnd(12) + '金额'.padEnd(10) + '附件'.padEnd(6) + '来源'.padEnd(16) + '内容');
  for (const i of invoices) {
    console.log(String(i.发票号).padEnd(22) + '  ' + String(i.开票日期 || '').padEnd(10) + '  '
      + String(i.金额.toFixed(2)).padEnd(8) + '  ' + String(i.附件数).padEnd(4) + '  '
      + String(i.来源).padEnd(14) + '  ' + (i.内容 || '').slice(0, 26));
  }
} finally {
  await b.close();
}
