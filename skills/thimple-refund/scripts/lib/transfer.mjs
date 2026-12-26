// Internal routing only. No path from workflow --apply or --audit to the send action.
import {randomUUID} from 'node:crypto';
import {basename,join} from 'node:path';
import {existsSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {atomic,digest,json,sourceId} from './workflow.mjs';
import {actionBuffer,stableRead} from './ui-wait.mjs';
import {assertDraft,readAttachments,readPayments,replaceClaimAttachment} from './claim-actions.mjs';
import {STATE_DIR} from './paths.mjs';

const plans=new WeakMap();
const exact={exact:true}, timeout=6000;
const rule='无（不选项目，需要流转给下一人）';
const requireOk=(ok,msg)=>{if(!ok)throw Error(msg)};
const rowsKey=rows=>digest(rows.map(r=>JSON.stringify(r)).sort());
const names=rows=>rows.map(([n])=>n.replace(/^其他_/,''));
const masked=s=>s.replace(/\d{6,}/g,'***');
const area=(page,label)=>page.locator('.fq-label:visible').filter({hasText:label}).locator('xpath=ancestor::*[contains(@class,"fq-area")][1]');
function validate(o){
  requireOk(/^CL\d+$/.test(o.docNo)&&Number.isFinite(o.amount)&&o.amount>0,'需精确单号与核实后的报销金额');
  const files=[o.bFile,o.cFile];
  requireOk(files.every(f=>typeof f==='string'&&/\.xlsx$/i.test(f))&&basename(files[0])!==basename(files[1]),'须指定两份不同的 B、C 表');
  return files;
}
export function planFormReplacement(rows,o){
  const files=validate(o),old=o.oldFiles||[];
  requireOk(Array.isArray(old)&&new Set(old).size===old.length,'旧件清单有重复');
  const targets=files.map(f=>basename(f));
  const counts=n=>rows.filter(([a,src])=>src==='报销单'&&[n,'其他_'+n].includes(a)).length;
  for(const n of old){
    requireOk(n===basename(n)&&/\.xlsx$/i.test(n)&&!targets.includes(n),'旧件必须是独立的表格文件名');
    requireOk(counts(n)===1,'原报销单旧件不存在或不唯一');
  }
  for(const n of targets)requireOk(counts(n)<=1&&names(rows).filter(v=>v===n).length===counts(n),'目标附件重名或来源异常');
  const missing=files.filter(f=>!counts(basename(f)));
  const keep=rows.filter(([n,src])=>src!=='报销单'||!old.includes(n.replace(/^其他_/,'')));
  return {missing,keep,old,targets};
}
async function financial(page,o){
  const {lines}=await readPayments(page,o.docNo);
  const text=await page.locator('body').innerText();
  const num=re=>Number(text.match(re)?.[1].replaceAll(',',''));
  const total=num(/报销金额[：:]\s*([\d,.]+)/),diff=num(/支付差额[：:]\s*(-?[\d,.]+)/);
  requireOk(total===o.amount&&diff===0&&lines.length&&lines.every(l=>l.收款方&&l.金额>=0)&&
    lines.reduce((a,l)=>a+Math.round(l.金额*100),0)===Math.round(total*100),'金额、支付或差额不符');
  return rowsKey(lines);
}
const readRows=(p,o)=>stableRead(p,()=>readAttachments(p,o.docNo));
export async function replaceFormPair(page,o,ops){
  plans.delete(page);
  const files=validate(o),fingerprints=files.map(f=>sourceId(f));
  const before=await financial(page,o),initial=await readRows(page,o);
  const {missing,old}=planFormReplacement(initial,o);
  const verifyFinance=async()=>requireOk(before===await financial(page,o),'支付信息变化，停止附件操作');
  // A same-name record is not proof of content. Require an explicit version check.
  for(const f of files.filter(f=>!missing.includes(f)))
    requireOk(o.verifiedExisting?.includes(basename(f)),'已挂同名文件须先核实版本，不自动覆盖');
  if(missing.length){
    await ops.uploadClaimAttachments(page,missing);
    await ops.saveAndReload(page);
  }
  let current=await readRows(page,o);
  const shouldRemove=new Set(missing.map(f=>basename(f)));
  requireOk(!planFormReplacement(current,o).missing.length&&
    rowsKey(current.filter(([n])=>!shouldRemove.has(n.replace(/^其他_/,''))))===rowsKey(initial),'新件或原附件回读不符，保留旧件');
  await verifyFinance();
  for(const oldFile of old){
    requireOk(rowsKey(await readRows(page,o))===rowsKey(current),'删除前附件已变化');
    requireOk(files.every((f,i)=>sourceId(f)===fingerprints[i]),'本地文件已变化');
    await replaceClaimAttachment(page,{docNo:o.docNo,oldFile,newFile:o.cFile},ops);
    const expected=current.filter(([n,src])=>src!=='报销单'||![oldFile,'其他_'+oldFile].includes(n));
    current=await readRows(page,o);
    requireOk(rowsKey(current)===rowsKey(expected),'非目标附件发生变化');
    await verifyFinance();
  }
  return {status:'attachments_verified',docNo:o.docNo,added:missing.map(f=>basename(f)),removed:old,count:current.length,
    receipt:digest([o.docNo,rowsKey(current),before,fingerprints])};
}

export function parseTransferHistory(cards){
  const events=cards.map(s=>{
    const m=s.match(/操作时间[：:]\s*(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/);
    const status=s.match(/单据状态[：:]\s*(\S+)/)?.[1];
    const pair=s.split('操作时间')[0].trim().split(/[\s→➜]+/).filter(Boolean);
    requireOk(m&&status&&pair.length===2,'流转记录格式无法核实');
    return {time:m[1],from:pair[0],to:pair[1],status};
  }).sort((a,b)=>b.time.localeCompare(a.time));
  if(events.length>1)requireOk(events[0].time!==events[1].time,'最新流转时间不唯一');
  return events;
}
async function history(page,doc,after=false){
  const link=page.getByText(doc,exact);
  if(after){
    const row=page.locator('.el-table__body-wrapper tr:visible').filter({has:link});
    await row.getByText(doc,exact).click({timeout});
  }else{
    await assertDraft(page,doc);
    await page.locator('.fq-button:visible').filter({has:page.locator('.fq-icon-reset')}).getByText('流转',exact).click({timeout});
  }
  const drawer=page.locator('.el-drawer:visible').filter({hasText:new RegExp('单据流转状态一览[：:]\\s*'+doc+'(?!\\d)')});
  await drawer.waitFor({timeout});
  try{
    await actionBuffer(page);
    const cards=drawer.locator('.el-card:visible').filter({hasText:'操作时间'});
    const list=await stableRead(page,()=>cards.allInnerTexts());
    if(!list.length)requireOk(!after&&/暂无数据|暂无流转记录/.test(await drawer.innerText()),'未读到流转基线');
    return parseTransferHistory(list);
  }finally{
    await drawer.locator('.el-drawer__close-btn:visible').click({timeout});
    await drawer.waitFor({state:'hidden',timeout});await actionBuffer(page);
  }
}
const journal=(o)=>join(STATE_DIR,'tmp','transfer-state',o.docNo+'.json');
async function snapshot(page,o){
  const files=validate(o);
  const rows=await readRows(page,o),pay=await financial(page,o);
  const receipt=digest([o.docNo,rowsKey(rows),pay,files.map(f=>sourceId(f))]);
  requireOk(receipt===o.receipt,'附件、文件版本或支付变化，请重新核验');
  requireOk(!planFormReplacement(rows,{...o,oldFiles:[]}).missing.length,'B/C表不齐');
  const mode=area(page,'项目使用权限').locator('[class*=selected],[aria-checked=true]').filter({hasText:rule});
  requireOk((await mode.innerText({timeout})).trim()===rule,'当前不是转交下一人的模式');
  const who=await area(page,'下一级流转人').locator('input:visible').inputValue({timeout});
  const match=who.trim().match(/^(.+?)\s*[（(](\d{4}(?:\*{4}|\d{4})\d{2})[）)]$/);
  const id=String(o.nextId);
  const maskId=id.slice(0,4)+'****'+id.slice(-2);
  requireOk(match&&match[1]===o.to&&(match[2]===maskId||match[2]===id),'下一级流转人身份未唯一核实');
  const fields=await page.evaluate(()=>({
    values:[...document.querySelectorAll('input,textarea,select')].filter(e=>e.offsetWidth).map(e=>[e.value,e.checked]),
    tables:[...document.querySelectorAll('.el-table__body-wrapper')].filter(e=>e.offsetWidth).map(e=>e.innerText)
  }));
  return {docNo:o.docNo,from:o.from,to:o.to,id:maskId,amount:o.amount,diff:0,attachments:names(rows).sort().map(masked),receipt,fields:digest(fields)};
}
export async function prepareTransfer(page,opts){
  plans.delete(page);
  const o=structuredClone(opts);
  validate(o);
  requireOk(o.from?.trim()&&o.to?.trim()&&o.from!==o.to&&/^\d{4}(?:\d{4}|\*{4})\d{2}$/.test(String(o.nextId))&&o.receipt,'须核实经办人、下一级姓名学号与附件回执');
  const file=journal(o);
  if(existsSync(file))requireOk(json(file).status==='verified','上次发送结果未知，只能回读');
  const files=validate(o),rows=await readRows(page,o),pay=await financial(page,o);
  requireOk(o.receipt===digest([o.docNo,rowsKey(rows),pay,files.map(f=>sourceId(f))]),'附件或单号变化，请重新核验');
  const prior=await history(page,o.docNo);
  requireOk(!prior.length||prior[0].to===o.from,'当前经办人与最近接收人不符');
  requireOk(await page.locator('.fq-label:visible').filter({hasText:/^\*?项目$/}).evaluateAll(ls=>ls.every(l=>{
    const a=l.closest('.fq-area');
    return a&&a.innerText.trim()===l.innerText.trim()&&![...a.querySelectorAll('input,textarea')].some(e=>e.value);
  })),'已选经费项目或项目状态不明，不能自动切换');
  await page.getByText(rule,exact).click({timeout});
  await actionBuffer(page);
  const inp=area(page,'下一级流转人').locator('input:visible');
  await inp.fill(o.to,{timeout});await inp.press('Enter',{timeout});await actionBuffer(page,1500);
  const view=await snapshot(page,o);
  const id=randomUUID();
  const record={o,prior,view,id,expires:Date.now()+600000};
  plans.set(page,record);
  const {fields,receipt,...preview}=view;
  return {status:'awaiting_user_confirmation',id,preview};
}
export function cancelTransfer(page){return plans.delete(page)}
export function verifyNewTransfer(prior,events,from,to){
  const latest=events[0];
  return !!latest&&latest.from===from&&latest.to===to&&latest.status==='流转待选项目'&&
    (!prior.length||latest.time>prior[0].time)&&events.length===prior.length+1&&digest(events.slice(1))===digest(prior);
}
export async function verifyTransfer(page,docNo){
  requireOk(/^CL\d+$/.test(docNo),'单号不符');
  const file=journal({docNo}),r=json(file);
  requireOk(r.docNo===docNo,'回执单号不符');
  if(r.status==='verified')return r;
  for(let i=0;i<3;i++){
    try{
      const events=await history(page,docNo,true);
      if(verifyNewTransfer(r.prior,events,r.from,r.to)){
        const result={docNo,status:'verified',event:events[0]};
        atomic(file,result);return result;
      }
    }catch{if(await page.locator('.el-drawer:visible,.el-dialog:visible,.el-message-box:visible').count())break}
    await page.waitForTimeout(500*(i+1));
  }
  return {status:'unverified',docNo,message:'未找到唯一新增记录。只读复查，禁止重复发送'};
}
export function takeApproval(map,page,answer){
  const r=map.get(page);map.delete(page);
  requireOk(r&&r.expires>Date.now()&&answer?.id===r.id&&answer?.decision==='confirm_transfer'&&answer?.docNo===r.o.docNo&&answer?.to===r.o.to,'缺少本次用户确认或确认已失效');
  return r;
}
export async function confirmTransfer(page,answer){
  const {o,prior,view}=takeApproval(plans,page,answer);
  const file=journal(o);
  mkdirSync(join(STATE_DIR,'tmp','transfer-state'),{recursive:true,mode:0o700});
  const lock=file+'.lock';
  writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});
  try{
    if(existsSync(file)){
      const last=json(file);
      requireOk(last.status==='verified'&&prior[0]?.time>last.event.time,'已有发送记录或结果待查，禁止重发');
    }
    requireOk(digest(prior)===digest(await history(page,o.docNo)),'流转历史已变化，需重新确认');
    requireOk(digest(view)===digest(await snapshot(page,o)),'确认后数据变化，需重新确认');
    const button=page.locator('.fq-button:visible').filter({has:page.locator('.fq-icon-submit')}).getByText('提交',exact);
    requireOk(await button.count()===1,'未找到唯一流转提交按钮');
    atomic(file,{docNo:o.docNo,status:'sending',from:o.from,to:o.to,prior});
    try{await button.click({timeout});await actionBuffer(page,900)}catch{/* Unknown outcome: read only. */}
    return await verifyTransfer(page,o.docNo);
  }finally{unlinkSync(lock)}
}
