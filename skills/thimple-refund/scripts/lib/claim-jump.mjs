import {actionBuffer} from './ui-wait.mjs';
// claim-jump.mjs —— 票夹勾选完成后的「跳转报销」固定动作
// 前提：调用方已经用 selectWalletBatch(page, batch, {apply:true}) 勾好本批票（回读一致）。
// 本函数不点最终「提交」；只是把弹窗里的 报销类型/下一级流转人 都选好并点「跳转报销」生成单据。

export async function jumpToReimburse(page, { invoiceNos, reportType = '境内差旅报销', nextPerson, nextId }) {
  const set = new Set((invoiceNos || []).map((n) => String(n).replace(/\s/g, '')));
  if (!set.size) throw Error('invoiceNos 为空');

  await page.locator('button:visible').filter({ hasText: '跳转报销' }).first().click();
  const dlg = page.locator('.el-dialog:visible').filter({ hasText: '报销类型' }).last();
  await dlg.waitFor({ timeout: 8000 });

  // ① 弹窗票号集合 == 本批集合
  const dt = await dlg.innerText();
  const nums = [...new Set(dt.match(/\d{20}/g) || [])];
  const missing = [...set].filter((n) => !nums.includes(n));
  const extra = nums.filter((n) => !set.has(n));
  if (missing.length || extra.length) throw Error(`弹窗票号不符：缺 ${missing.length} 多 ${extra.length}`);

  // ② 报销类型（自定义 input，不是 el-select）
  const tsp = dlg.locator('input[placeholder="请选择报销类型"]');
  await tsp.click(); await actionBuffer(page,800,{timeout:30000});
  const opts = page.getByText(reportType, { exact: true });
  let clicked = false;
  for (let i = (await opts.count()) - 1; i >= 0; i--) { if (await opts.nth(i).isVisible()) { await opts.nth(i).click(); clicked = true; break; } }
  if (!clicked) throw Error('找不到可见的报销类型选项：' + reportType);
  await actionBuffer(page,600,{timeout:30000});

  // ③ 下一级流转人：输入姓名 → 回车检索 → 必须是已带学号的那条（不是随便下来一条）
  if (nextPerson) {
    const inp = dlg.locator('input[placeholder*="输入内容后回车检索"]').first();
    await inp.fill(nextPerson); await inp.press('Enter'); await actionBuffer(page,1800,{timeout:30000});
    const got = await inp.inputValue();
    const match=got.trim().match(/^(.+?)\s*[（(]([0-9*]+)[）)]$/);
    if(!match||match[1].trim()!==nextPerson||!/^\d{4}[0-9*]+\d{2}$/.test(match[2]))throw Error('未取得唯一带学号的流转人');
    if(nextId&&![String(nextId),String(nextId).slice(0,4)+'****'+String(nextId).slice(-2)].includes(match[2]))throw Error('流转人学号不符');
  }

  // ④ 点弹窗里的「跳转报销」
  await dlg.locator('button').filter({ hasText: '跳转报销' }).last().click({ timeout: 8000 });
  await actionBuffer(page,3000,{timeout:30000});
  return { url: page.url(), title: await page.title(), bodyHead: (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 300) };
}
