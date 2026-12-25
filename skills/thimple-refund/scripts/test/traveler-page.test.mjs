// Local fixture only. Run with node test/traveler-page.test.mjs and installed Chrome.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {reconcileTravelers,searchTraveler,ensureClaimReady} from '../lib/claim.mjs';
const browser=await chromium.launch({channel:'chrome'});
try {
  const page=await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
  单据号 CL123 差旅基础信息 *出差人 <span id="names"></span> 请确认出差人是否完整
  <button onclick="dlg.hidden=false">添加人员</button>
  <button onclick="localStorage.people=names.innerText">暂存</button>
  <div class="el-dialog" id="dlg" hidden>人员筛选
  <label class="fq-checkbox-option" id="campus" onclick="this.classList.toggle('fq-checkbox-option-selected')"><span>校内</span></label>
  <input placeholder="输入完整姓名或工号" onkeydown="if(event.key==='Enter'&&campus.classList.contains('fq-checkbox-option-selected')&&this.value==='丙')results.hidden=false">
  <div class="el-table" id="results" hidden><div class="el-table__body-wrapper">
  <table><tbody><tr><td><label class="el-checkbox__inner">选择<input type="checkbox" id="picked"></label></td><td>丙</td></tr></tbody></table>
  </div></div>
  <button onclick="if(picked.checked)names.innerText+='、丙';dlg.hidden=true">确定</button>
  <button onclick="dlg.hidden=true">取消</button></div>
  <script>names.innerText=localStorage.people||'甲、乙'</script>`}));
  await page.goto('https://fixture.invalid/');
  const args={docNo:'CL123',roster:['甲','乙','丙']};
  const search=await searchTraveler(page,{name:'丙'});
  assert.equal(search.status,'唯一匹配');
  assert.equal(await page.locator('#names').innerText(),'甲、乙');
  await ensureClaimReady(page);
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div class="v-modal">遮罩</div>'));
  await assert.rejects(ensureClaimReady(page),/遮挡/);
  await page.locator('.v-modal').evaluate(el=>el.remove());
  await page.reload();
  const result=await reconcileTravelers(page,args);
  assert.deepEqual(result.actual,args.roster);
  assert.equal(result.ok,true);
  assert.deepEqual((await reconcileTravelers(page,args)).events,[]);
  console.log('本地模拟页面通过');
} finally {await browser.close()}
