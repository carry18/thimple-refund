import {actionBuffer} from './ui-wait.mjs';
// 使用已有登录会话。所有主表动作在指定单号下执行。
import {basename} from 'node:path';
import {ensureClaimReady} from './traveler-reconcile.mjs';
const timeout=5000;
const exact={exact:true};
const table=(p,label)=>p.locator('.el-table:visible').filter({hasText:label});
const main=t=>t.locator(':scope > .el-table__body-wrapper tbody tr');
const dialog=(p,label)=>p.locator('.el-dialog:visible').filter({hasText:label});
const area=(root,label)=>root.locator('.fq-label').filter({hasText:label}).locator('xpath=ancestor::*[contains(@class,"fq-area")][1]');
async function only(loc,what) {
  await loc.first().waitFor({state:'attached',timeout});
  if(await loc.count()!==1) throw Error(what+'不唯一');
  return loc;
}
export async function assertDraft(page,docNo) {
  await ensureClaimReady(page);
  const found=(await page.locator('body').innerText()).match(/单据号\s*[:：]?\s*(CL\d+)/);
  if(!docNo || found?.[1]!==docNo) throw Error('原单号不符');
}
export async function closeReadDrawer(page,dr) {
  if(await dr.isVisible()){
    await dr.locator('.el-drawer__close-btn:visible').click({timeout});
    await dr.waitFor({state:'hidden',timeout});
  }
  await page.locator('.v-modal:visible').first().waitFor({state:'hidden',timeout});
  await ensureClaimReady(page);
}
export async function openItinerary(page,name) {
  await ensureClaimReady(page);
  if(!name?.trim()) throw Error('缺少姓名');
  const tr=table(page,'闭环否').locator('tr').filter({has:page.locator('td').filter({hasText:new RegExp('^\\s*'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:\\s|[（(]|$)')})});
  const button=tr.locator('button[title="修改行程详情与特殊情况说明"]:visible');
  await (await only(button,'行程人员')).click({timeout});
  await actionBuffer(page);
  const dr=page.locator('.el-drawer:visible').filter({hasText:'行程详情'});
  await dr.waitFor({timeout});
  try {
    const owner=(await dr.innerText()).match(/当前人员\s*[:：]\s*([^\s（(]+)/)?.[1];
    if(owner!==name)throw Error('抽屉姓名不符');
    return dr;
  } catch(e){await closeReadDrawer(page,dr);throw e;}
}
export async function readItineraries(page,docNo,names) {
  const results=[];
  for(const name of new Set(names)){
    await assertDraft(page,docNo);
    const dr=await openItinerary(page,name);
    try{
      const rows=main(table(dr,'交通工具').filter({hasText:'报销金额'}));
      await rows.first().waitFor({state:'attached',timeout}).catch(()=>{});
      await dr.locator('.el-loading-mask:visible').first().waitFor({state:'hidden',timeout});
      const data=await rows.evaluateAll(rs=>rs.map(r=>Array.from(r.cells,c=>c.innerText.trim().replace(/\s+/g,' '))));
      const legs=parseLegs(data);
      const text=await dr.innerText();
      results.push({name,legs,状态:!legs.length?'未读到行程':text.includes('当前行程不完整')?'未闭合':text.includes('当前行程完整')?'闭合':'待核实'});
    } finally {await closeReadDrawer(page,dr);}
  }
  return results;
}
export function parseLegs(rows){
  let date='';
  return rows.map(cells=>{
    const i=cells.findIndex(c=>c.includes('→'));
    if(i<1 || cells.length<i+4)throw Error('行程列发生变化，需核查');
    date=cells.slice(0,i).find(c=>/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(c))||date;
    return {日期:date||'待核实',路线:cells[i],交通工具:cells[i+1],金额:cells[i+2],票号:cells[i+3]};
  });
}
export function formatItineraries(results){
  return results.map(r=>[r.name+'｜'+r.状态,...r.legs.map(l=>[l.日期,l.路线,l.交通工具,l.金额+' 元'].join('　'))].join('\n')).join('\n\n');
}
export async function setTravelType(page,docNo,type){
  await assertDraft(page,docNo);
  const value=type==='因公出差'?'公务出差':type;
  const input=area(page,'差旅类型').locator('input:visible');
  if(await input.inputValue({timeout})===value)return;
  await input.click({timeout});
  await actionBuffer(page);
  await page.getByText(value,exact).filter({visible:true}).click({timeout});
  await actionBuffer(page);
  if(await input.inputValue()!==value)throw Error('差旅类型未生效');
}
export async function chooseTicketCategory(page,docNo,no,category){
  await assertDraft(page,docNo);
  if(!/^\d{8,25}$/.test(no))throw Error('需完整票号');
  const row=await only(main(table(page,'票据代码号码').filter({hasText:'报销事项'})).filter({has:page.getByText(String(no),exact)}),'票号');
  if(await row.getByText(category,exact).count())return '已归类';
  await row.getByText('请选择报销事项',exact).click({timeout});
  await actionBuffer(page);
  await dialog(page,'报销事项调整').getByText(category,exact).click({timeout});
  await actionBuffer(page);
  return '已选择，需核对后续表单';
}
export async function selectCity(page,form,label,fullPath){
  const parts=fullPath.split('-');
  if(parts.length!==3||!parts.every(Boolean))throw Error('需省-市-区县全称');
  await area(form,label).locator('.fq-search').click({timeout});
  await actionBuffer(page);
  const geo=dialog(page,'地区选择'), input=geo.locator('input:visible').first();
  await input.fill(parts.at(-1),{timeout});await input.press('Enter');
  await actionBuffer(page);
  await geo.getByText(fullPath,exact).click({timeout});
  await actionBuffer(page);
  await geo.waitFor({state:'hidden',timeout});
}
export async function selectTransport(page,form,mode,seat){
  const field=area(form,'交通工具').locator('input');
  await field.click({timeout});
  await actionBuffer(page);
  for(const label of [mode,seat]){
    await page.getByText(label,exact).filter({visible:true}).click({timeout});
    await actionBuffer(page);
  }
  if(await field.inputValue()!==mode+'/'+seat)throw Error('交通工具或席别不符');
}
export async function readPayments(page,docNo) {
  await assertDraft(page,docNo);
  const lines=[];
  for(const key of ['收款单位名称','收款人']){
    const t=await only(table(page,key),key);
    const heads=(await t.locator(':scope > .el-table__header-wrapper th').allTextContents()).map(x=>x.trim());
    const i=heads.indexOf(key),j=heads.indexOf('金额');
    if(i<0||j<0)throw Error('支付表头不完整');
    const rows=await main(t).evaluateAll((rs,[i,j])=>rs.map(r=>[i,j].map(k=>r.cells[k].querySelector('input')?.value||r.cells[k].innerText.trim())),[i,j]);
    for(const [who,raw] of rows){
      if(!raw||raw==='-')continue;
      const value=Number(raw.replaceAll(',',''));
      if(!Number.isFinite(value)||(!who&&value))throw Error('支付行无法识别');
      lines.push({方式:key==='收款人'?'对私':'对公',收款方:who.replace(/\d{6,}/g,'***'),金额:value});
    }
  }
  return {lines,total:lines.reduce((a,r)=>a+Math.round(r.金额*100),0)/100};
}
export async function getIssuers(page,docNo){
  await assertDraft(page,docNo);
  if((await readPayments(page,docNo)).lines.some(l=>l.方式==='对公'&&l.金额))throw Error('已有对公金额，禁止覆盖');
  await page.getByText('获取开票单位',exact).filter({visible:true}).click({timeout});
  await actionBuffer(page);
  await main(table(page,'收款单位名称')).locator('input').first().waitFor({state:'attached',timeout});
}
export async function readAttachments(page,docNo){
  await assertDraft(page,docNo);
  const t=await only(table(page,'附件来源').filter({hasText:'附件名称'}),'非合同附件表');
  const heads=(await t.locator(':scope > .el-table__header-wrapper th').allTextContents()).map(s=>s.trim());
  const cols=['附件名称','附件来源'].map(k=>heads.indexOf(k));
  if(cols.includes(-1))throw Error('无法核对附件表头');
  return main(t).evaluateAll((rs,cols)=>rs.map(r=>cols.map(i=>r.cells[i].querySelector('input')?.value||r.cells[i].innerText.trim())),cols);
}
export async function replaceClaimAttachment(page,{docNo,oldFile,newFile},ops){
  const prev=basename(oldFile),next=basename(newFile);
  if(prev===next)throw Error('替换需不同文件名');
  const matches=(rows,file)=>rows.filter(([n,src])=>src==='报销单'&&[file,'其他_'+file].includes(n));
  const stable=rows=>JSON.stringify(rows.map(r=>JSON.stringify(r)).sort());
  let rows=await readAttachments(page,docNo);
  const old=matches(rows,prev),exists=matches(rows,next);
  if(!old.length&&exists.length===1)return '已替换';
  if(old.length!==1||exists.length>1)throw Error('附件缺失或重名');
  const keep=rows.filter(r=>!old.includes(r)&&!exists.includes(r));
  if(!exists.length)await ops.uploadClaimAttachments(page,[newFile]);
  await ops.saveAndReload(page);
  rows=await readAttachments(page,docNo);
  const added=matches(rows,next);
  if(added.length!==1||stable(rows)!==stable([...keep,...old,...added]))throw Error('新附件未通过回读，保留旧件');
  const target=table(page,'附件来源').locator('tr').filter({has:page.getByText(old[0][0],exact)});
  await target.locator('button.el-button--danger:visible').filter({has:page.locator('.fq-icon-delete')}).click({timeout});
  await actionBuffer(page);
  await page.locator('.el-message-box:visible').filter({hasText:'是否确定删除该附件'}).getByText('确定',exact).click({timeout});
  await actionBuffer(page);
  await page.locator('.v-modal:visible').first().waitFor({state:'hidden',timeout});
  await ops.saveAndReload(page);
  if(stable(await readAttachments(page,docNo))!==stable([...keep,...added]))throw Error('替换后附件列表不符');
  return '替换已回读';
}

export async function parseClaimSection(page,docNo,section) {
  await assertDraft(page,docNo);
  const label={行程:'AI行程重新解析',住宿:'AI住宿水单解析'}[section];
  if(!label)throw Error('解析范围不明');
  await page.getByText(label,exact).filter({visible:true}).click({timeout});
  await actionBuffer(page,500,{timeout:60000});
  await page.locator('.el-loading-mask:visible').first().waitFor({state:'hidden',timeout:60000});
  await assertDraft(page,docNo);
  return '已触发，请核实解析结果';
}
export async function readStayRows(page,docNo){
  await assertDraft(page,docNo);
  return main(await only(table(page,'住宿天数'),'住宿表')).evaluateAll(rs=>rs.map(r=>Array.from(r.cells,c=>[c.innerText.trim(),...Array.from(c.querySelectorAll('input'),e=>e.value)].filter(Boolean).join(' '))));
}
export async function removeSubsidy(page,docNo,name,save) {
  await assertDraft(page,docNo);
  const t=await only(table(page,'伙食补助'),'补助表');
  const rows=()=>main(t).evaluateAll(rs=>rs.map(r=>r.cells[1].innerText.trim()));
  const before=await rows();
  if(!before.includes(name))throw Error('补助人员未匹配');
  if(before.filter(n=>n===name).length!==1)throw Error('同名补助行');
  await t.locator('tr').filter({has:page.getByText(name,exact)}).locator('button[title="删除补助信息"]:visible').click({timeout});
  await actionBuffer(page,900);
  await save(page);
  await assertDraft(page,docNo);
  if(JSON.stringify((await rows()).sort())!==JSON.stringify(before.filter(n=>n!==name).sort()))throw Error('补助人员变化异常');
}
export async function selectLinkedInvoice(page,form,no){
  if(!/^\d{8,25}$/.test(no))throw Error('需完整票号');
  const field=area(form,'关联发票');
  await field.locator('.fq-search').click({timeout});
  await actionBuffer(page);
  const dlg=dialog(page,'发票选择');
  await dlg.getByText(String(no),exact).filter({visible:true}).click({timeout});
  await actionBuffer(page);
  await dlg.waitFor({state:'hidden',timeout});
  if(!(await field.innerText()).includes(String(no)))throw Error('票号回读不符');
}
export async function fillLegValues(form,{date,amount}){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(amount)||amount<=0)throw Error('行程日期或金额无效');
  const day=area(form,'行程日期').locator('input'),money=area(form,'实报金额').locator('input');
  await day.fill(date,{timeout});await day.press('Enter');await day.press('Tab');
  await actionBuffer(form.page());
  await money.click({timeout});await money.selectText();await money.press('Backspace');
  await money.pressSequentially(amount.toFixed(2),{delay:60});await money.press('Tab');
  await actionBuffer(form.page());
  if(await day.inputValue()!==date||Number((await money.inputValue()).replaceAll(',',''))!==amount)throw Error('行程日期或金额回读不符');
}
