import {actionBuffer} from './ui-wait.mjs';
// A missing person is independent of route explanations and allowance rules.
export async function reconcile(roster, io) {
  const people = roster.map(p => typeof p === 'string' ? {name:p} : p);
  const expected = people.map(p => p.name);
  if (!expected.length || expected.some(n => !n?.trim()) || new Set(expected).size !== expected.length)
    throw Error('全量名单缺失或有同名，先按学号核实');
  const events = [];
  let actual = await io.read();
  const extra = () => actual.filter(n => !expected.includes(n));
  const unsafe = () => extra().length || new Set(actual).size !== actual.length;
  for (const person of people) {
    const {name} = person;
    if (unsafe()) break;
    if (actual.includes(name)) continue;
    const result = await io.add(person);
    if (result !== true) {
      events.push({name, status:result});
      continue;
    }
    await io.save();
    const before = actual;
    actual = await io.read();
    if (!actual.includes(name) || actual.length !== before.length+1 || before.some(n => !actual.includes(n)) || unsafe())
      throw Error(name+' 暂存回读与预期不符，停止写入并复查原单');
    events.push({name,status:'已回读'});
  }
  const missing = expected.filter(n => !actual.includes(n));
  return {ok:!unsafe() && !missing.length, actual, missing, extra:extra(), events};
}

export async function ensureClaimReady(page) {
  const overlays = page.locator('.el-drawer:visible,.el-dialog:visible,.el-message-box:visible,.v-modal:visible');
  if (await overlays.count()) throw Error('主表被遮挡，先核对并关闭当前抽屉或弹窗');
}

export async function searchTraveler(page, person) {
  return lookup(page, person, false);
}

export async function pickTraveler(page, person) {
  return lookup(page, person, true);
}

async function lookup(page, {name,sid}, apply) {
  const start = Date.now();
  await ensureClaimReady(page);
  const id = String(sid ?? '').trim();
  if (!name?.trim() || (id && !/^\d+$/.test(id))) throw Error('需完整姓名，学号缺失时留空');
  await page.getByText('添加人员',{exact:true}).first().click({timeout:8000});
  const dlg = page.locator('.el-dialog:visible').filter({hasText:'人员筛选'});
  await dlg.waitFor({timeout:8000});
  await actionBuffer(page);
  try {
  async function setScope(label, wanted) {
    const option = dlg.locator('label.fq-checkbox-option,label.el-checkbox')
      .filter({hasText:new RegExp('^\\s*'+label+'(?:人员)?\\s*$')});
    if (!wanted && !await option.count()) return;
    await option.waitFor({timeout:4000});
    const checked = () => option.evaluate(el => el.classList.contains('fq-checkbox-option')
      ? el.classList.contains('fq-checkbox-option-selected')
      : el.querySelector('input[type=checkbox]')?.checked);
    if (await checked() !== wanted) await option.click({timeout:4000});
    if (await checked() !== wanted) throw Error(label+'检索状态未确认');
  }
  await setScope('校外',false);
  await setScope('校内',true);
  const input = dlg.locator('input[placeholder*="输入完整姓名或工号"]');
  await input.fill(id || name);
  const resultRows = dlg.locator('.el-table:visible > .el-table__body-wrapper tbody tr:visible');
  const old = await resultRows.allInnerTexts();
  const sent = Date.now();
  await input.press('Enter');
  if (old.length) await page.waitForTimeout(1800);
  else await resultRows.first().waitFor({timeout:3500}).catch(e=>{if(e.name!=='TimeoutError')throw e});
  await actionBuffer(page);
  await dlg.locator('.el-loading-mask:visible').first().waitFor({state:'hidden',timeout:8000});
  const table = dlg.locator('.el-table:visible');
  const rows = table.locator(':scope > .el-table__body-wrapper tbody tr:visible');
  const count = await rows.count();
  const total = (await dlg.innerText()).match(/共\s*(\d+)\s*条/);
  const candidates = await rows.evaluateAll(rs=>rs.map(r=>Array.from(r.cells,c=>c.innerText.trim().replace(/(\d{4})\d{4,}(\d{2})/g,'$1****$2')).filter(Boolean)));
  const queryMs = Date.now()-sent;
  async function cancel(reason) {
    await dlg.locator('button:visible').filter({hasText:/^\s*(取消|关闭)\s*$/}).last().click({timeout:4000});
    await dlg.waitFor({state:'hidden',timeout:4000});
    return apply ? reason : {status:reason,count,candidates,queryMs,totalMs:Date.now()-start};
  }
  if ((total && +total[1] !== count) || await dlg.locator('.btn-next:enabled:visible,.btn-prev:enabled:visible').count())
    return await cancel('分页结果不完整');
  if (count !== 1) return await cancel(count ? '多候选，需核实学号' : '校内无匹配');
  const cells = (await rows.locator(':scope > td').allInnerTexts()).map(s=>s.trim());
  if (!cells.includes(name) || (id && !cells.includes(id))) return await cancel('姓名或学号未精确匹配');
  if (!apply) return await cancel('唯一匹配');
  const box = rows.locator('input[type=checkbox]');
  if (!await box.isChecked()) await rows.locator('.el-checkbox__inner').click({timeout:4000});
  await actionBuffer(page);
  if (!await box.isChecked()) throw Error('未选中目标人员');
  await dlg.locator('button:visible').filter({hasText:/^\s*确定\s*$/}).last().click({timeout:8000});
  await dlg.waitFor({state:'hidden',timeout:8000});
  return true;
  } finally {
    if (await dlg.isVisible()) {
      await dlg.locator('button:visible').filter({hasText:/^\s*(取消|关闭)\s*$/}).last().click({timeout:3000});
      await dlg.waitFor({state:'hidden',timeout:3000});
    }
    await page.locator('.v-modal:visible').first().waitFor({state:'hidden',timeout:3000});
  }
}
