import {createHash} from 'node:crypto';
import {stableRead} from './ui-wait.mjs';
import {assertDraft,readPayments} from './claim-actions.mjs';
import {compareAmounts} from './brief.mjs';
import {auditCorporateBank} from './corporate-bank.mjs';
import {auditLodging} from './lodging.mjs';

const money=x=>/^\d+(?:,\d{3})*(?:\.\d{1,2})?$/.test(String(x))?Math.round(Number(String(x).replaceAll(',',''))*100):NaN;
const same=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const person=s=>s.split(/[（(]/)[0].trim();
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function snapshot(page,docNo){
  await assertDraft(page,docNo);
  const data=await page.evaluate(()=>{
    const value=d=>[...d.querySelectorAll('input,textarea')].map(i=>i.value.trim()).join('/')||d.innerText.trim();
    const labels=[...document.querySelectorAll('.fq-label')].filter(l=>l.offsetWidth);
    const fields=['差旅类型','差旅事由','出差日期','出差地点','出差人'].map(k=>{
      const l=labels.find(x=>x.innerText.replace(/[\s*]/g,'')===k);
      return l?value(l.closest('.fq-area')).replace(l.innerText,'').trim():'';
    });
    const tables=[...document.querySelectorAll('.el-table')].filter(t=>t.offsetWidth);
    function read(label){
      const ts=tables.filter(t=>[...t.querySelectorAll(':scope>.el-table__header-wrapper th')].some(h=>h.innerText.trim()===label));
      if(ts.length!==1)throw Error('无法唯一读取表格 '+label);
      const t=ts[0],heads=[...t.querySelectorAll(':scope>.el-table__header-wrapper th')].map(h=>h.innerText.trim());
      return [...t.querySelectorAll(':scope>.el-table__body-wrapper tbody tr')].map(r=>{
        const cells=[...r.cells];
        if(label==='伙食补助')return cells.map(value);
        const obj=Object.fromEntries(cells.map((d,i)=>[heads[i],value(d)]));
        if(label==='闭环否')for(const k of ['闭环否','说明否']) obj[k]=cells[heads.indexOf(k)].querySelector('i')?.className||obj[k];
        return obj;
      });
    }
    const text=document.body.innerText;
    return {fields,amount:text.match(/报销金额：\s*([\d,.]+)/)?.[1],diff:text.match(/支付差额：\s*([\d,.]+)/)?.[1],
      tickets:read('开票内容'),trips:read('闭环否'),stays:read('住宿天数'),sub:read('伙食补助'),cases:read('情况类型'),files:read('附件名称'),
      errors:document.querySelectorAll('.el-form-item__error,.is-error .el-input__inner').length,
      casesOpen:/填报异常|未填写地点/.test(text)};
  });
  data.lines=(await readPayments(page,docNo)).lines;
  return data;
}
export function inspectDraft(d,o,{detailsOnly=false}={}){
  const issues=[],pending=[],amounts=compareAmounts(d,d.lines,o.formTotal);
  if(!detailsOnly)issues.push(...amounts.异常);
  if(d.errors||d.casesOpen)issues.push('页面存在填报异常');
  const [type,purpose,dates,city,people]=d.fields;
  const datePair=s=>/^\d{4}-\d\d-\d\d\/\d{4}-\d\d-\d\d$/.test(s)&&s.slice(0,10)<=s.slice(-10);
  if(!type||!purpose||!datePair(dates)||!city||!people)issues.push('差旅基础字段缺失或日期异常');
  if(!o.names?.length)pending.push('完整出差名单');
  else if(!same(o.names,d.trips.map(r=>person(r.人员)))||!same(o.names,people.split('请确认出差人')[0].trim().split(/[、,，]/).map(person)))issues.push('出差人或行程名单不符');
  for(const r of d.trips){
    const n=person(r.人员);
    if(!r.日期||!r.路线||!r.人员类型)issues.push(n+'行程缺项');
    if(!/el-icon-success|^是$/.test(r.闭环否)&&!d.cases.some(c=>c.情况类型==='行程不闭合'&&c.出行人.split(/[、,，]/).includes(n)&&c.具体情况说明?.trim()))issues.push(n+'行程闭环或说明待查');
  }
  if(d.cases.some(r=>!r.情况类型||!r.出行人||!r.具体情况说明||/_{3,}/.test(r.具体情况说明)))issues.push('情况说明不完整');
  const ids=d.tickets.map(r=>r.票据代码号码);
  if(!ids.length||new Set(ids).size!==ids.length||ids.some(x=>!x))issues.push('票号缺失或重复');
  if(!o.batch?.length)pending.push('本批票据清单');
  else if(!same(d.tickets.map(r=>r.票据代码号码+'='+money(r.票据金额)),o.batch.map(r=>r.发票号+'='+money(r.金额))))issues.push('本批票号或票面金额不符');
  let total=0;
  for(const [i,r] of d.tickets.entries()){
    const a=money(r.报销金额),b=money(r.票据金额);
    if(!r.报销事项||!Number.isFinite(a+b)||a>b)issues.push('票据第'+(i+1)+'行分类或金额异常');
    total+=a;
    if(/住宿/.test(r.报销事项)||d.stays.some(s=>s.票据代码号码===r.票据代码号码)){
      const stays=d.stays.filter(s=>s.票据代码号码===r.票据代码号码);
      if(!stays.length||stays.reduce((v,s)=>v+money(s.报销金额),0)!==a)issues.push('住宿票与住宿明细金额不符');
    }
  }
  for(const r of d.stays){
    const dates=r.入离店时间||'';
    const nights=(Date.parse(dates.slice(-10))-Date.parse(dates.slice(0,10)))/86400000;
    if(!ids.includes(r.票据代码号码)||!r.住宿人||!r.住宿地点||!r.住宿标准||!datePair(dates)||nights<=0||nights!==Number(r.住宿天数)||!Number.isFinite(money(r.报销金额)))issues.push((r.住宿人||'住宿')+'地点、标准、日期、晚数或关联票异常');
  }
  const subsidy=d.sub.map(r=>{
    const a=money(r[4]||'0')+money(r[6]||'0');
    if(!r[1]||r.length<7||!Number.isFinite(a))issues.push('补助行无法核实');
    total+=a;return r[1]+'='+a;
  });
  if(!Array.isArray(o.subsidies))pending.push('补助计划');
  else if(!same(subsidy,o.subsidies.map(r=>r.name+'='+money(r.amount))))issues.push('补助人员或金额不符');
  if(total!==money(d.amount))issues.push('票据实报加补助与单据总额不符');
  if(detailsOnly)return {issues,pending};
  if(!o.payments)pending.push('支付计划');
  else {
    const expected=['对公','对私'].flatMap(k=>(o.payments[k]||[]).map(r=>[k,r.单位||r.姓名,r.学号||'',money(r.金额)].join('|')));
    const actual=d.lines.map(r=>[r.方式,r.方式==='对私'?person(r.收款方):r.收款方,r.方式==='对私'?r.收款方.match(/[（(]([^）)]+)[）)]/)?.[1]||'':'',money(r.金额)].join('|'));
    if(!same(expected,actual))issues.push('逐笔支付方式、收款方、学号或金额不符');
  }
  if(o.requirePair){
    if(!o.settlementTotal)pending.push('B决算表缺失或未通过核验');
    else if(money(o.settlementTotal)!==money(o.formTotal))issues.push('B、C两表金额或核算范围不符');
  }
  if(!Array.isArray(o.files))pending.push('应附文件清单');
  else for(const f of o.files)if(!f||d.files.filter(r=>[f,'其他_'+f].includes(r.附件名称)).length!==1)issues.push('附件缺失或重复 '+f);
  const fingerprint=Object.fromEntries(Object.entries(d).map(([k,v])=>[k,hash(v)]));
  if(o.before)for(const k of Object.keys(fingerprint))if(o.before[k]!==fingerprint[k])issues.push('刷新前后变化 '+k);
  return {issues,pending,amounts,fingerprint};
}
export async function auditDraft(page,o){
  const d=await stableRead(page,()=>snapshot(page,o.docNo),{timeout:10000});
  const result=inspectDraft(d,{...o,requirePair:true});
  if(!o.pairFiles||new Set(o.pairFiles).size!==2||!o.pairFiles.every(f=>o.files?.includes(f)))result.pending.push('B、C两份独立附件清单待确认');
  if(d.stays.length||o.plan?.length){
    if(!o.plan?.length)result.pending.push('住宿地点依据');
    else if((await auditLodging(page,o)).some(r=>r.status!=='ok'))result.issues.push('住宿地点缺失或不符');
  }
  const companies=d.lines.filter(r=>r.方式==='对公').map(r=>r.收款方);
  const checked=[];
  for(const file of o.bankInvoices||[]){
    const b=await auditCorporateBank(page,o.docNo,file);
    checked.push(b.收款单位);
    if(!b.bankOK)result.issues.push('对公开户行未核实');
    if(!b.accountOK)result.issues.push('对公银行账号未核实');
  }
  if(!same(companies,checked))result.pending.push('对公发票银行信息');
  await assertDraft(page,o.docNo);
  if(hash(d)!==hash(await snapshot(page,o.docNo))) throw Error('核验期间页面发生变化，需重新只读检查');
  result.ok=!result.issues.length&&!result.pending.length;
  return result;
}

export async function auditDetails(page,o){
  const d=await stableRead(page,()=>snapshot(page,o.docNo),{timeout:10000});
  return inspectDraft(d,o,{detailsOnly:true});
}
