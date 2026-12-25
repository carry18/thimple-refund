import {actionBuffer} from './ui-wait.mjs';
// Playwright Page 由上层会话持有。本模块不登录、不关闭浏览器、不跳转或提交。
import { cssCandidates } from './sel.mjs';
import { selectBatch } from './batch-selection.mjs';

export async function selectWalletBatch(page, batch, options) {
  const css = id => cssCandidates('wallet.' + id)[0];
  const table = page.locator(css('table') + ':visible').filter({hasText: '发票号'}).filter({hasText: '票面金额'});
  const pager = page.locator(css('pager'));
  const main = table.locator(css('mainRows'));
  const locations = new Map();
  const position = async () => Number(await pager.locator('.el-pager .active').innerText());
  const token = () => main.first().textContent();
  async function turn(direction) {
    const before = await token(), current = await position();
    const button = pager.locator(direction > 0 ? '.btn-next' : '.btn-prev');
    if (await button.isDisabled()) throw Error('翻页按钮不可用');
    await button.click({timeout: 5000});
    await actionBuffer(page);
    for (let i = 0; i < 60; i++) {
      await page.waitForTimeout(150);
      if (await position() === current + direction && await main.count() && await token() !== before &&
          !await table.locator(css('loadingMask') + ':visible').count()) return;
    }
    throw Error('票夹翻页未稳定');
  }
  async function go(n) {
    for (let i = 0; i < 200; i++) {
      const current = await position();
      if (current === n) return;
      await turn(current < n ? 1 : -1);
    }
    throw Error('分页超出安全范围');
  }
  const box = row => row.locator(css('checkbox'));
  const adapter = {
    async readAll() {
      if (await table.count() !== 1 || await pager.count() !== 1) throw Error('无法唯一定位票夹');
      await go(1);
      const total = Number((await pager.innerText()).match(/共\s*(\d+)\s*条/)?.[1]);
      if (!total) throw Error('无法确认票夹总条数');
      const heads = (await table.locator(':scope > .el-table__header-wrapper th').allTextContents()).map(s => s.trim());
      const fields = ['发票号','票面金额','发票状态'];
      if (fields.some(h => heads.indexOf(h) < 0 || heads.indexOf(h) !== heads.lastIndexOf(h))) throw Error('票夹列缺失或重复');
      const all = [];
      for (let n = 1; n <= 200; n++) {
        const count = await main.count();
        if (!count || await position() !== n) throw Error('分页位置异常');
        for (let i = 0; i < count; i++) {
          const row = main.nth(i), cells = await row.locator(':scope > td').allTextContents();
          const record = Object.fromEntries(fields.map(h => [h,cells[heads.indexOf(h)]?.trim()]));
          const input = box(row);
          if (await input.count() !== 1) throw Error('复选框不唯一');
          all.push({...record, checked: await input.isChecked(), disabled: await input.isDisabled()});
          locations.set(record.发票号, {n, column:heads.indexOf('发票号')});
        }
        if (await pager.locator('.btn-next').isDisabled()) break;
        await turn(1);
      }
      if (all.length !== total) throw Error('分页数量不完整');
      await go(1);
      return all;
    },
    async ensureChecked(key) {
      const {n,column} = locations.get(key);
      await go(n);
      const cell = page.locator(`td:nth-child(${column + 1})`).filter({hasText:new RegExp(`^\\s*${key}\\s*$`)});
      const row = main.filter({has:cell});
      if (await row.count() !== 1 || await box(row).isDisabled()) throw Error('目标行变化或被禁用');
      if (await box(row).isChecked()) return;
      const fixed = table.locator(css('leftRows')).filter({has:cell});
      const control = (await fixed.count() === 1 ? fixed : row).locator('label.el-checkbox:visible');
      if (await control.count() !== 1) throw Error('目标行没有唯一可见勾选框');
      await control.click({timeout:5000});
      await actionBuffer(page);
      if (!await box(row).isChecked()) throw Error('勾选后未生效');
    },
  };
  return selectBatch(batch, adapter, options);
}
