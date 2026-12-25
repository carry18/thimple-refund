import {actionBuffer,stableRead,retryLookup,LookupPending} from './ui-wait.mjs';
// 输入与完整账号仅在本地内存中流转。对话仅使用 preview。
import {randomUUID} from 'node:crypto';
import {verifiedSeller,validAccount,mask,bankEquivalence,auditCorporateBank} from './corporate-bank.mjs';
import {assertDraft} from './claim-actions.mjs';

const norm=x=>typeof x==='string'?x.normalize('NFKC').replace(/\s+/g,''):'';
const same=(a,b)=>norm(a)===norm(b);
const safe=x=>norm(x).replace(/\d{4,}/g,'***');
const timeout=5500;
const pending=new WeakMap();
const noWrite=new WeakSet();
const readable=x=>!!norm(x.company)&&!!norm(x.bank)&&!/[＊*…]|\.\.\./.test(x.bank+x.company)&&validAccount(norm(x.account));
const preview=x=>({单位:safe(x.company),开户行:safe(x.bank),账号:mask(norm(x.account)),地区:safe(x.region)});
const exact={exact:true};
const fail=message=>{throw Error(message)};
const fingerprint=x=>JSON.stringify(x);
export function matchCorporatePayee(expected,rows) {
  if(!readable(expected)||!bankEquivalence(expected,expected).equivalent)return {status:'incomplete',matches:[]};
  const matches=[], uncertain=[];
  rows.forEach((x,i)=>{
    if(!norm(x.company)||/[＊*…]/.test(x.company))uncertain.push(i);
    else if(same(x.company,expected.company)){
      if(!readable(x))uncertain.push(i);
      else if(bankEquivalence(expected,x).equivalent)matches.push(i);
    }
  });
  const status=uncertain.length?'unverified':matches.length>1?'multiple':matches.length?'unique':rows.length?'mismatch':'empty';
  return {status,matches,uncertain};
}
async function target(page,ctx){
  await assertDraft(page,ctx.docNo);
  const table=page.locator('.el-table:visible').filter({hasText:'收款单位名称'}).filter({hasText:'银行账号'});
  const rows=table.locator(':scope > .el-table__body-wrapper tbody tr');
  const entries=await rows.evaluateAll(rs=>rs.map(r=>r.cells[1].innerText.trim()));
  let ids=entries.flatMap((x,i)=>same(x,ctx.expected.company)?[i]:[]);
  if(!ids.length)ids=entries.flatMap((x,i)=>!x||x==='请选择收款单位名称'?[i]:[]);
  if(await table.count()!==1||ids.length!==1)fail('无法唯一定位收款单位或空白对公行');
  return rows.nth(ids[0]);
}
async function close(dlg){
  if(!await dlg.isVisible())return;
  await dlg.getByText('关闭',exact).filter({visible:true}).click({timeout});
  await dlg.waitFor({state:'hidden',timeout});
}
function options(dlg){
  return dlg.locator('.el-table:visible').filter({hasText:'银行名称'}).locator(':scope > .el-table__body-wrapper tbody tr');
}
async function readOptions(dlg){
  const heads=(await dlg.locator('.el-table:visible').filter({hasText:'银行名称'}).locator(':scope > .el-table__header-wrapper th').allTextContents()).map(s=>s.trim());
  const columns=['单位名称','银行名称','银行账号','省、市、自治区'].map(k=>heads.indexOf(k));
  if(columns.slice(0,3).some(i=>i<0||heads.lastIndexOf(heads[i])!==i))fail('往来单位表头不完整');
  const rows=await options(dlg).evaluateAll((rs,cols)=>rs.map(r=>{
    const [company,bank,account,region]=cols.map(i=>r.cells[i]?.innerText.trim()||'');
    return {company,bank,account,region};
  }),columns);
  const total=(await dlg.innerText()).match(/共\s*(\d+)\s*条/);
  if(await dlg.locator('.btn-next:enabled:visible,.btn-prev:enabled:visible').count())
    fail('分页不完整，禁止新增或自动选择');
  if(!total||Number(total[1])!==rows.length)throw new LookupPending('候选行数与分页总数不符');
  return rows;
}
async function search(page,ctx,fn){
  const row=await target(page,ctx);
  await row.locator('.fq-search').click({timeout});
  const dlg=page.locator('.el-dialog:visible').filter({hasText:'选择往来单位'});
  await dlg.waitFor({timeout});
  try{
    const favorite=dlg.locator('label').filter({hasText:'仅显示本人收藏'});
    if(await favorite.count()!==1)fail('无法确认收藏过滤状态');
    if(await favorite.evaluate(el=>el.querySelector('input')?.checked||el.matches('.is-checked,.fq-checkbox-option-selected')))
      await favorite.click({timeout});
    if(!await favorite.evaluate(el=>!el.matches('.is-checked,.fq-checkbox-option-selected') &&
      (el.querySelector('input')?.checked===false||el.classList.contains('fq-checkbox-option'))))fail('收藏过滤仍开启');
    const input=dlg.locator('input[placeholder*="输入单位名称"]');
    // 打开弹窗本身会发起首次检索，先等自动加载，避免与回车查询并发。
    const lookup=await retryLookup(page,async()=>{
    await actionBuffer(page,650,{timeout:5500});
    if(!same(await input.inputValue(),ctx.expected.company)){
      await input.fill(ctx.expected.company,{timeout});
      await actionBuffer(page);
    }
    // 空表必须有本轮查询的加载/结果变更证据，不能把默认“暂无数据”当作未建档。
    await dlg.evaluate(el=>{
      const s={changed:false};
      s.observer=new MutationObserver(ms=>{
        if(ms.some(m=>m.target.closest?.('.el-table__body-wrapper,.el-table__empty-block,.el-pagination')||
          [...m.addedNodes].some(n=>n.matches?.('.el-loading-mask'))))s.changed=true;
      });
      s.observer.observe(el,{childList:true,subtree:true,characterData:true});
      el.__thimpleLookup=s;
    });
    try {
      await input.press('Enter');
      await page.waitForFunction(()=>[...document.querySelectorAll('.el-dialog')].some(el=>el.__thimpleLookup?.changed),null,{timeout})
        .catch(e=>{if(e.name==='TimeoutError')throw new LookupPending('未收到本次检索的更新信号');throw e;});
      await actionBuffer(page,280,{timeout:5500});
      return await stableRead(page,async()=>{
        if(!same(await input.inputValue(),ctx.expected.company))fail('查询单位已改变');
        if(await dlg.locator('.el-loading-mask:visible').count())throw new LookupPending('检索尚未完成');
        return readOptions(dlg);
      });
    } finally {
      await dlg.evaluate(el=>{el.__thimpleLookup?.observer.disconnect();delete el.__thimpleLookup;});
    }
    });
    const rows=lookup.value;
    const result=matchCorporatePayee(ctx.expected,rows);
    return await fn({dlg,rows,result,attempts:lookup.attempts,reasons:lookup.reasons});
  }finally{
    if(!pending.has(page)){
      await close(dlg);
      await page.locator('.v-modal:visible').first().waitFor({state:'hidden',timeout});
    }
  }
}
const summary=({rows,result,attempts,reasons})=>({...result,attempts,reasons,candidates:rows.map(preview)});
async function context(page,{docNo,invoiceFile}){
  return {docNo,invoiceFile,expected:await verifiedSeller(page,docNo,invoiceFile)};
}
export async function searchCorporatePayees(page,opts){
  return search(page,await context(page,opts),summary);
}
const formOf=page=>page.locator('.el-dialog:visible').filter({has:page.locator('.el-dialog__title').filter({hasText:/^(?:新增|添加)往来单位$/})});
const fieldLabels={company:/^\*?(?:往来)?单位名称$/,bank:/^\*?(?:银行名称|开户行|开户银行)$/,account:/^\*?银行账号$/,region:/^\*?(?:省、市、自治区|省份|地区)$/};
async function formState(form,values){
  const state={};
  for(const [key,label] of Object.entries(fieldLabels)){
    const field=form.locator('.fq-area,.el-form-item').filter({has:form.page().locator('.fq-label,.el-form-item__label').filter({hasText:label})}).locator('input:visible');
    if(key==='region'&&!await field.count())continue;
    if(await field.count()!==1)fail('新增字段不唯一，停止自动填表');
    if(values){
      if(!values[key])fail('缺少新增字段 '+key+'，请先核实');
      if(!same(await field.inputValue(),values[key]))await field.fill(values[key],{timeout});
      await field.press('Tab');
      await actionBuffer(form.page());
    }
    state[key]=await field.inputValue();
  }
  if(await form.locator('input:visible,textarea:visible,select:visible').count()!==Object.keys(state).length)
    fail('存在未核实的其他新增字段');
  return state;
}
async function stage(page,ctx,opts,{dlg,result,rows}){
  if(!['empty','mismatch'].includes(result.status))return summary({rows,result});
  if(noWrite.has(page))fail('上次保存结果未核实，禁止再次新增');
  await dlg.getByText('添加往来单位',exact).filter({visible:true}).click({timeout});
  const form=formOf(page);
  await form.waitFor({timeout});
  await actionBuffer(page);
  try{
    const values={...ctx.expected,account:norm(ctx.expected.account).replaceAll('-',''),region:opts.region};
    await formState(form,values);
    const data=await formState(form);
    if(!same(data.company,values.company)||!bankEquivalence(values,data).equivalent||
       (data.region!==undefined&&!same(data.region,values.region)))fail('新增表单回读不符');
    const code=randomUUID().slice(0,8);
    pending.set(page,{ctx,form,dlg,rows,data,code,until:Date.now()+600000});
    return {status:'awaiting_confirmation',单号:ctx.docNo,票号尾六位:ctx.expected.invoiceNo.slice(-6),
      ...preview(data),原因:result.status,确认口令:'确认新增 '+code};
  }catch(e){await close(form);throw e;}
}
export async function prepareCorporatePayee(page,opts){
  const ctx=await context(page,opts);
  return search(page,ctx,s=>stage(page,ctx,opts,s));
}
export async function cancelCorporatePayee(page){
  const p=pending.get(page);
  if(!p)return false;
  pending.delete(page);
  await close(p.form);await close(p.dlg);
  return true;
}

// 确认与预填分两次调用。口令只在原 Page、原单、同一份表单有效。
export async function confirmCorporatePayee(page,userReply){
  const p=pending.get(page);
  if(!p||typeof userReply!=='string'||userReply.trim()!=='确认新增 '+p.code)fail('尚未收到本次新增的明确确认');
  if(Date.now()>p.until||fingerprint(await formState(p.form))!==fingerprint(p.data)){
    await cancelCorporatePayee(page);
    fail('预览过期或字段变化，请重新预填并确认');
  }
  // 清空旧许可并重查，防止等待期间已有他人建档。
  await cancelCorporatePayee(page);
  await page.locator('.v-modal:visible').first().waitFor({state:'hidden',timeout});
  const ctx=await context(page,p.ctx);
  if(fingerprint(ctx)!==fingerprint(p.ctx))fail('发票或单据已变化，原确认无效');
  const recheck=await search(page,ctx,s=>{
    if(fingerprint(s.rows)!==fingerprint(p.rows))return {status:'candidates_changed',...{current:summary(s)}};
    return stage(page,ctx,{region:p.data.region},s);
  });
  if(recheck.status!=='awaiting_confirmation')return recheck;
  const now=pending.get(page);
  pending.delete(page);
  if(!now||fingerprint(now.data)!==fingerprint(p.data)||Date.now()>p.until)fail('重查结果变化，停止保存');
  const save=now.form.locator('button:visible').filter({hasText:/^\s*(?:保存|确定)\s*$/});
  if(await save.count()!==1)fail('未定位到唯一新增保存按钮');
  if(!(await page.locator('body').innerText()).includes(ctx.docNo)||
     fingerprint(await formState(now.form))!==fingerprint(p.data))fail('保存前单号或表单不符');
  noWrite.add(page);
  await save.click({timeout});
  await now.form.waitFor({state:'hidden',timeout});
  await close(now.dlg);
  await page.locator('.v-modal:visible').first().waitFor({state:'hidden',timeout});
  const after=await searchCorporatePayees(page,ctx);
  if(after.status!=='unique')return {status:'save_unverified',current:after};
  noWrite.delete(page);
  return {status:'created_verified',...preview(now.data)};
}

const picks=new WeakMap();
async function resolve(page,opts,saveAndReload){
  const ctx=await context(page,opts);
  const out=await search(page,ctx,async s=>{
    const {result,rows,dlg}=s;
    const previous=picks.get(page);
    picks.delete(page);
    let i=result.matches[0];
    if(opts.choice!==undefined){
      if(!previous||previous.signature!==fingerprint([ctx,rows])||
          !Number.isInteger(opts.choice)||!result.matches.includes(opts.choice-1))fail('候选或用户选择已变化，需重选');
      i=opts.choice-1;
    }else if(result.status==='multiple'){
      picks.set(page,{signature:fingerprint([ctx,rows])});
      return {...summary(s),可选序号:result.matches.map(j=>j+1)};
    }else if(result.status!=='unique'){
      if(opts.prepare===true)return stage(page,ctx,opts,s);
      return summary(s);
    }
    if(opts.apply!==true)return summary(s);
    if(fingerprint(await readOptions(dlg))!==fingerprint(rows))fail('候选已变化');
    const list=options(dlg);
    const selected=list.nth(i);
    const checked=selected.locator('input[type=checkbox]');
    if(!await checked.isChecked({timeout}))await selected.getByText(rows[i].company,exact).click({timeout});
    await actionBuffer(page);
    if(!await checked.isChecked({timeout})||await list.locator('input:checked').count()!==1||
      fingerprint(await readOptions(dlg))!==fingerprint(rows))fail('勾选未唯一命中');
    await dlg.getByText('确定',exact).filter({visible:true}).click({timeout});
    await dlg.waitFor({state:'hidden',timeout});
    return {status:'selected'};
  });
  if(out.status!=='selected')return out;
  const audit=()=>auditCorporateBank(page,ctx.docNo,ctx.invoiceFile);
  const before=await audit();
  if(!before.equivalent)fail('选用后不匹配，未暂存');
  await saveAndReload(page);
  const after=await audit();
  if(!after.equivalent)fail('暂存回读不一致');
  return {status:'verified',audit:after};
}
export {resolve as resolveWithSave};
