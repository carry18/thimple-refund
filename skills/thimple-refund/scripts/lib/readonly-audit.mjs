// Read-only routing. The cache is never a source of authorisation or write progress.
import {execute as execFileSync} from './external.mjs';
import {existsSync} from 'node:fs';
import {actionBuffer,stableRead} from './ui-wait.mjs';
import {atomic,json,digest,sourceId} from './workflow.mjs';
import {bankEquivalence,extractSellerBankInfo} from './corporate-bank.mjs';

const money=s=>/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(String(s))?Math.round(Number(String(s).replaceAll(',',''))*100):NaN;
const amounts=l=>(l.match(/[\d,]+\.\d{2}(?![.\d])/g)||[]).map(money);
const sum=a=>a.reduce((s,v)=>s+v,0);
const unique=(a,why)=>{if(a.length!==1)throw Error(why);return a[0]};
const manual=(reason)=>({level:'待人工核实',ok:false,issues:[],pending:[reason]});
export function classifyAudit(kind,issues=[],pending=[]){
  if(issues.length||kind==='unknown'||(kind==='draft'&&pending.length))return '待人工核实';
  return kind==='snapshot'?'快照核验':'完整核验';
}
export function routeStatus(status){
  if(status==='待修改')return 'draft';
  if(/^(流转|待选项目|待审批|审批中|已审批|已提交|已完成|已报销|待审核|审核中|已审核|已归档|已支付)/.test(status))return 'snapshot';
  return 'unknown';
}
export async function detectClaimStatus(page,doc){
  if(!/^CL\d+$/.test(doc))throw Error('需精确单号');
  await page.getByText('单据管理',{exact:true}).first().click({timeout:8000});
  await actionBuffer(page);
  const row=page.locator('.el-table__body-wrapper tr:visible').filter({has:page.getByText(doc,{exact:true})});
  await row.first().waitFor({timeout:12000});
  const data=await stableRead(page,()=>row.evaluate(r=>{
    const cells=[...r.cells].map(d=>d.innerText.trim());
    const heads=[...r.closest('.el-table').querySelectorAll(':scope>.el-table__header-wrapper th')].map(h=>h.innerText.trim());
    const status=cells[heads.findIndex(h=>/^(单据|业务|报销)?状态$/.test(h))]||cells.find(s=>/^(待修改$|流转|待选项目|待审批|审批中|已审批|已提交|已完成|已报销|待审核|审核中|已审核|已归档|已支付)/.test(s));
    return {status,amount:cells.find(s=>/^[\d,]+\.\d{2}$/.test(s))};
  }));
  return {...data,kind:routeStatus(data.status||''),row};
}
export function newestPreview(cards,status){
  const list=cards.map((s,i)=>({i,time:s.match(/操作时间[：:]\s*(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/)?.[1],state:s.match(/单据状态[：:]\s*(\S+)/)?.[1]}));
  if(!list.length||list.some(r=>!r.time||!r.state))throw Error('快照时间或状态缺失');
  list.sort((a,b)=>b.time.localeCompare(a.time));
  if(list[0].time===list[1]?.time||list[0].state!==status)throw Error('最新快照不唯一或状态与列表不符');
  return list[0];
}
export async function readClaimPreview(page,row,doc,status){
  await row.getByText(doc,{exact:true}).click({timeout:5000});
  const drawer=page.locator('.el-drawer:visible').filter({hasText:doc});
  const link=drawer.getByText('预览',{exact:true}).filter({visible:true});
  await link.first().waitFor({timeout:9000});
  await actionBuffer(page);
  const cards=drawer.locator('.el-card:visible').filter({hasText:'操作时间'});
  const cardInfo=async()=>cards.allInnerTexts();
  const latest=newestPreview(await stableRead(page,cardInfo),status);
  const preview=cards.nth(latest.i).getByText('预览',{exact:true}).filter({visible:true});
  if(await preview.count()!==1)throw Error('最新操作无唯一快照');
  const current=newestPreview(await cardInfo(),status);
  if(current.time!==latest.time||current.i!==latest.i)throw Error('预览发生更新，重新核验');
  const [response]=await Promise.all([
    page.waitForResponse(async r=>r.ok()&&/pdf|octet-stream/i.test(r.headers()['content-type']||'')&&
      (await r.body().catch(()=>null))?.subarray(0,4).toString()==='%PDF',{timeout:18000}),
    preview.click({timeout:5000})
  ]);
  const text=execFileSync('pdftotext',['-layout','-','-'],{input:await response.body(),encoding:'utf8',timeout:10000,maxBuffer:8*1024*1024});
  const ids=[...text.matchAll(/业务号\s*[:：]\s*(CL\d+)/g)].map(m=>m[1]);
  if(!ids.length||ids.some(id=>id!==doc)||!text.includes('境内差旅报销单')||!text.includes('本报销单所有发票总金额'))throw Error('快照单号或页面完整性无法确认');
  return {text,time:latest.time};
}
export function comparePreview(text,meta,o){
  const issues=[],pending=['完整票号','附件清单及版本','系统支付差额字段','逐段航班及舱等'];
  if(o.requirePair){
    if(!o.settlementTotal)pending.push('B决算表缺失或未通过核验');
    else if(money(o.settlementTotal)!==money(o.formTotal))issues.push('B、C两表金额或核算范围不符');
  }
  const test=(ok,label)=>{if(!ok)issues.push(label)};
  const lines=text.split('\n').map(l=>l.trim().replace(/\s+/g,' '));
  const part=(a,b)=>{const i=text.indexOf(a),j=text.indexOf(b,i+a.length);if(i<0||j<0)throw Error('缺少快照区段 '+a);return text.slice(i+a.length,j)};
  const rows=(a,b)=>part(a,b).split('\n').map(l=>l.trim().replace(/\s+/g,' '));
  const travel=rows('交通信息','住宿信息').filter(l=>/^\d+ /.test(l)&&l.includes('→'));
  const stays=rows('住宿信息','补充说明');
  const paid=rows('支付信息','以下为票据信息').filter(l=>/^\d+ /.test(l));
  const tickets=rows('以下为票据信息','本报销单所有发票总金额').filter(l=>/\.\.\.\d+/.test(l));
  const invoice=money(text.match(/本报销单所有发票总金额[:：]\s*([\d,.]+)/)?.[1]);
  const total=money(meta.amount),sheet=money(o.formTotal);
  if(!travel.length||!tickets.length||!paid.length||![invoice,total].every(Number.isFinite))throw Error('预览不具备可核实的明细和金额');
  const actualType=text.match(/出差类型[：:]\s*(\S+)/)?.[1];
  const actualPurpose=text.match(/出差事由\s+(.+?)\s+出差地点/)?.[1]?.trim();
  if(!o.type||!actualType)pending.push('差旅类型');
  else test(actualType===(o.type==='因公出差'?'公务出差':o.type),'差旅类型');
  if(!o.purpose||!actualPurpose)pending.push('差旅事由');
  else test(actualPurpose===o.purpose,'差旅事由与本地配置不一致');
  if(o.names?.length){
    test(travel.length===o.names.length&&o.names.every(n=>travel.filter(l=>l.split(' ')[1]===n).length===1),'出差人及交通行');
  }else pending.push('出差名单');
  for(const r of travel.filter(l=>/ [xX×] /.test(l)))test(r.includes('√')&&part('补充说明','支付信息').includes(r.split(' ')[1])&&text.includes('行程不闭合'),'不闭合说明');
  if(o.batch?.length){
    test(o.batch.length===tickets.length&&sum(o.batch.map(t=>money(t.金额)))===invoice,'票数或票面合计');
    const matched=new Set();
    for(const l of tickets){
      const tail=l.match(/\.\.\.(\d+)/)[1];
      const found=o.batch.filter(t=>typeof t.发票号==='string'&&t.发票号.endsWith(tail));
      test(tail.length>=6&&found.length===1&&!matched.has(tail)&&amounts(l)[0]===money(found[0]?.金额),'票号尾号或票面金额');
      matched.add(tail);
    }
  }else pending.push('本批票据清单');
  const hotel=stays.filter(l=>/\.\.\.\d+/.test(l));
  if(hotel.length!== (o.plan||[]).length)issues.push('住宿行数与计划不符');
  for(const s of o.plan||[]){
    const l=unique(hotel.filter(r=>r.split(' ')[1]===s.name&&s.invoice.endsWith(r.match(/\.\.\.(\d+)/)[1])),'住宿人或票号无法唯一匹配');
    const i=stays.indexOf(l),dates=l.match(/(\d{4}\.\d\d\.\d\d)-(\d{4}\.\d\d\.\d\d) (\d+)/);
    const words=l.split(' ')[2];
    const place=[stays[i-1]||'',words,stays[i+1]||''].join('').replace(/\s/g,'');
    const target=s.place.split('-').slice(1).join('-');
    test(target&&place.includes(target)&&target.includes(words),'住宿区县');
    test(dates&&Number(dates[3])>0&&(Date.parse(dates[2].replaceAll('.','-'))-Date.parse(dates[1].replaceAll('.','-')))/86400000===Number(dates[3])&&/淡季:|旺季:/.test(l),'住宿日期、天数或标准');
    const ticket=o.batch?.find(t=>t.发票号===s.invoice);
    if(ticket)test(amounts(l).at(-2)===money(ticket.金额),'住宿票面金额');
  }
  const costs=rows('费用明细','交通信息').map(amounts).filter(a=>a.length);
  const fees=unique(costs,'费用汇总行不唯一');
  const allowance=sum((o.subsidies||[]).map(s=>money(s.amount)));
  if(!Array.isArray(o.subsidies))pending.push('补助计划');
  else{
    for(const s of o.subsidies){
      const r=unique(travel.filter(l=>l.split(' ')[1]===s.name),'补助人员无法匹配');
      test(sum(amounts(r).slice(2))===money(s.amount),'个人补助');
    }
    test(sum(travel.map(l=>sum(amounts(l).slice(2))))===allowance,'补助合计');
    test(sum(travel.map(l=>amounts(l)[1]))+sum(hotel.map(l=>amounts(l).at(-1)))+allowance===total,'交通、住宿与补助合计');
    if(allowance)test(sum(fees.slice(-2))===allowance,'费用明细补助');
  }
  const pub=paid.filter(l=>l.includes('对公转')),priv=paid.filter(l=>l.includes('网银对私'));
  const payment=sum(paid.map(l=>amounts(l).at(-1)));
  if(o.payments){
    test(pub.length===o.payments.对公.length&&priv.length===o.payments.对私.length&&pub.length+priv.length===paid.length,'支付行数');
    for(const r of o.payments.对私){
      const l=unique(priv.filter(l=>l.includes(' '+r.姓名+'（')),'个人支付身份待确认');
      const id=l.match(/（(\d+)）/)?.[1]||'';
      test(!!id&&[id,id.slice(0,4)+'****'+id.slice(-2)].includes(String(r.学号))&&amounts(l).at(-1)===money(r.金额),'对私身份或金额');
    }
    for(const r of o.payments.对公)test(pub.filter(l=>l.split(' ')[2]===r.单位&&amounts(l).at(-1)===money(r.金额)).length===1,'对公单位或金额');
  }else pending.push('支付计划');
  const checked=new Set();
  for(const f of o.bankInvoices||[]){
    const seller=extractSellerBankInfo(f);
    const r=unique(pub.filter(l=>l.split(' ')[2]===seller.company),'对公身份无法确认').split(' ');
    const bank=bankEquivalence(seller,{account:r[3],bank:r[4]});
    test(bank.bankOK,'开户行');test(bank.accountOK,'银行账号');
    if(bank.equivalent)checked.add(seller.company);
  }
  if(checked.size!==pub.length)pending.push('对公银行信息');
  test(payment===total,'支付合计');
  if(Number.isFinite(sheet))test(total===sheet,'报销表合计');else pending.push('报销表合计');
  return {level:classifyAudit('snapshot',issues,pending),ok:false,issues:[...new Set(issues)],pending,
    totals:{人数:travel.length,住宿:hotel.length,票数:tickets.length,票面:invoice/100,补助:allowance/100,支付:payment/100,报销表:sheet/100,对公核验:checked.size}};
}

export function compareAuditCheckpoint(previous,current){
  if(!previous?.result||previous.doc!==current.doc)return ['首次'];
  return ['状态','快照','核验依据','规则'].filter(k=>previous[k]!==current[k]);
}
export function auditPreviewCached({file,doc,meta,text,config,inputs,options,compare=comparePreview}){
  const key={doc,状态:digest([meta.status,meta.amount]),快照:digest([meta.time,text]),规则:'1.10.0-1',
    核验依据:digest([config,inputs.filter(Boolean).map(f=>existsSync(f)?sourceId(f):null)])};
  let prior;
  try{prior=json(file)}catch{}
  const changes=compareAuditCheckpoint(prior,key);
  if(!changes.length&&prior.result.level&&Array.isArray(prior.result.pending)&&Array.isArray(prior.result.issues)){
    return {变化:'无',上次结论:prior.result.level,ok:false,异常:prior.result.issues,待核:prior.result.pending};
  }
  const result=compare(text,meta,options());
  atomic(file,{...key,result});
  return {变化:changes,...result};
}
export async function auditByStatus(page,x,callbacks){
  const doc=x.s.docNo;
  try{
    const meta=await detectClaimStatus(page,doc);
    if(meta.kind==='draft')return await callbacks.draft(meta);
    if(meta.kind!=='snapshot')return manual('未识别的单据状态，未打开编辑页');
    const {text,time}=await readClaimPreview(page,meta.row,doc,meta.status);
    meta.time=time;
    return {单号:doc,状态:meta.status,快照时间:time,...auditPreviewCached({doc,meta,text,
      file:x.path('readonly-'+doc+'.json'),config:x.config,options:callbacks.options,
      inputs:[x.path('precheck.json'),x.path('人员总览.json'),x.path('支付计划.json'),x.config.form?.file,x.config.settlement?.file,
        ...(x.config.bankInvoices||[]),...(x.config.attachments||[])]})};
  }catch(e){
    return manual(/timeout/i.test(e.message)?'网页读取超时，不能复用旧结论':e.message.split('\n')[0].replace(/\d{6,}/g,'***').slice(0,90));
  }
}
