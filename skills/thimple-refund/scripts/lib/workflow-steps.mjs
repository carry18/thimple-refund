import {python} from './external.mjs';
import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {basename,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {atomic,digest,json,need,Pause,sourceId} from './workflow.mjs';
import {uploadCheck} from './brief.mjs';
import {launchSavedSession} from './session.mjs';
import {selectWalletBatch} from './wallet-selection.mjs';
import {jumpToReimburse} from './claim-jump.mjs';
import {stableRead} from './ui-wait.mjs';
import {auditByStatus,classifyAudit} from './readonly-audit.mjs';
import {auditDetails} from './draft-audit.mjs';
import * as c from './claim.mjs';

const script=f=>fileURLToPath(new URL('../'+f,import.meta.url));
const read=(x,n)=>existsSync(x.path(n))?json(x.path(n)):undefined;
const batch=x=>x.config.batch||read(x,'precheck.json')?.filter(r=>r.verdict==='upload').map(r=>({发票号:r.invoiceNo,金额:r.amount}));
const roster=x=>x.config.people||x.config.names||read(x,'人员总览.json')?.总体人员||[];
const names=x=>roster(x).map(p=>typeof p==='string'?p:p.name);
const same=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const ticket=r=>r.发票号+'='+Math.round(Number(String(r.金额).replaceAll(',',''))*100);
const plan=x=>x.config.payments||read(x,'支付计划.json');
const docs=x=>[...new Set([...(x.config.attachments||[]),x.config.form?.file,x.config.settlement?.file].filter(Boolean))];
function brief(x,mode){
  const args=[script('brief.mjs'),mode,x.config.src,x.path('.')];
  if(x.config.roster)args.push(x.config.roster);
  const r=spawnSync(process.execPath,args,{encoding:'utf8'});
  if(r.status!==0)throw Error('本地 '+mode+' 未完成，请查输出目录日志 '+(r.stderr||'').slice(0,250));
  return r.stdout.trim();
}
function uploads(x){
  const report=read(x,'pipeline-report.json');
  if(!report)return null;
  return uploadCheck(read(x,'precheck.json'),report,read(x,'recheck-report.json'),read(x,'precheck-gate.json'));
}
export function workbook(form,generate=false,kind='C'){
  need(form?.file,'需提供报销表路径和合计位置');
  need(generate||existsSync(form.file),'未找到报销表');
  const r=spawnSync(python,[script(kind==='B'?'workflow-settlement.py':'workflow-form.py')],{input:JSON.stringify(form),encoding:'utf8'});
  if(r.status!==0||!(Number(r.stdout)>0))throw new Pause((kind==='B'?'B决算表':'C报销表')+'待核实 '+(r.stderr||'需要 Python 和 openpyxl').trim().split('\n').at(-1));
  return Number(r.stdout);
}
export function checkFormPair(o){
  need(o.form?.file&&o.settlement?.file,'须同时提供 C 报销表和 B 决算表');
  need(basename(o.form.file)!==basename(o.settlement.file),'B、C表文件名不能相同');
}
export function requiredFiles(x){
  return [...new Set([...(x.config.files||[]),...docs(x).map(f=>basename(f))])];
}
export function missingAttachments(x,rows){
  checkFormPair(x.config);
  const expected=docs(x);
  need(new Set(expected.map(f=>basename(f))).size===expected.length,'附件文件名重复');
  need(expected.every(f=>present(rows,f)<=1),'附件重名');
  const others=rows.filter(([n])=>!expected.some(f=>present([[n]],f)));
  need(!others.some(([n])=>/TWF010[23]|(?:决算表|报销表).*\.xlsx?$/i.test(n)),'疑似已有其他版本B或C表，请先核实');
  return expected.filter(f=>!present(rows,f));
}
function options(x){
  let settlementTotal=null;
  if(x.config.settlement?.file&&existsSync(x.config.settlement.file)){
    try{settlementTotal=workbook(x.config.settlement,false,'B')}catch(e){if(!(e instanceof Pause))throw e}
  }
  return {docNo:x.s.docNo,batch:batch(x),names:names(x),plan:x.config.plan,
    subsidies:x.config.subsidies,payments:plan(x),files:requiredFiles(x),settlementTotal,requirePair:true,pairFiles:[x.config.form?.file,x.config.settlement?.file].filter(Boolean).map(f=>basename(f)),
    bankInvoices:x.config.bankInvoices||[],formTotal:workbook(x.config.form)};
}
function checkBatch(x){
  const b=batch(x);
  need(b?.length&&b.every(r=>typeof r.发票号==='string'&&r.发票号&&Number.isFinite(Number(r.金额)))&&new Set(b.map(r=>r.发票号)).size===b.length,'需完整且唯一的本批票号与金额');
  return b;
}
async function verify(page,x,doc){
  await c.assertDraft(page,doc);
  const b=checkBatch(x);
  const actual=await stableRead(page,()=>page.locator('.el-table:visible').filter({hasText:'开票内容'}).evaluate(t=>{
    const h=[...t.querySelectorAll(':scope>.el-table__header-wrapper th')].map(e=>e.innerText.trim());
    return [...t.querySelectorAll(':scope>.el-table__body-wrapper tbody tr')].map(r=>{
      const cell=k=>r.cells[h.indexOf(k)].innerText.trim();
      return {发票号:cell('票据代码号码'),金额:cell('票据金额')};
    });
  }));
  need(same(b.map(ticket),actual.map(ticket)),'原单与本批票号或金额不符');
}
const present=(rows,f)=>rows.filter(([name])=>[basename(f),'其他_'+basename(f)].includes(name)).length;
async function base(page){
  return page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('.fq-label')].filter(l=>l.offsetWidth).map(l=>{
    const area=l.closest('.fq-area'),input=area?.querySelector('input,textarea');
    return [l.innerText.replace(/[\s*]/g,''),input?.value||''];
  })));
}
const mapped=t=>t==='因公出差'?'公务出差':t;
function aligned(fields,o){
  return fields.差旅类型===mapped(o.type)&&fields.差旅事由===o.purpose;
}
async function routes(page,x){
  const result=await c.readItineraries(page,x.s.docNo,names(x));
  const text=c.formatItineraries(result);
  if(!x.audit)atomic(x.path('网页行程.json'),result);
  return {result,text};
}
export function makeSteps(launch=launchSavedSession){
  let session,opened;
  async function get(x,doc=x.s.docNo){
    session??=await launch();
    const {page}=session;
    if(doc&&doc!==opened){
      if(!session.onDraft)await c.openClaim(page,doc);
      await verify(page,x,doc);
      opened=doc;
    }
    return page;
  }
  async function save(p,x){
    await c.assertDraft(p,x.s.docNo);
    await c.saveAndReload(p);
    await verify(p,x,x.s.docNo);
  }
  async function check(x,before){
    const o=options(x),p=await get(x);
    const report=await c.auditDraft(p,{...o,before});
    const fields=await base(p);
    if(x.config.type&&fields.差旅类型!==mapped(x.config.type))report.issues.push('差旅类型不符');
    if(x.config.purpose&&fields.差旅事由!==x.config.purpose)report.issues.push('差旅事由不符');
    report.ok=!report.issues.length&&!report.pending.length;
    return report;
  }
  const summary=({fingerprint,...rest})=>rest;
  return {
    close:async()=>session?.browser.close(),
    verify:x=>get(x,x.doc),
    async audit(x){
      session??=await launch();
      const draft=async meta=>{
        if(!session.onDraft){
          await c.openClaim(session.page,x.s.docNo,{inManagement:true});
          await verify(session.page,x,x.s.docNo);
          opened=x.s.docNo;
        }
        const r=await check(x);
        if(names(x).length){
          const detail=await routes(await get(x),x);
          x.emit(detail.text);
          if(detail.result.some(t=>['未读到行程','待核实'].includes(t.状态)))r.pending.push('行程详情');
        }
        const level=classifyAudit('draft',r.issues,r.pending);
        return {单号:x.s.docNo,状态:meta.status,level,...summary(r),ok:level==='完整核验'};
      };
      if(session.onDraft)return draft({status:'待修改'});
      return auditByStatus(session.page,x,{draft,options:()=>({...options(x),type:x.config.type,purpose:x.config.purpose})});
    },
    async recover(x,key){
      if(key==='upload')return uploads(x)?.ok===true;
      if(!x.s.docNo)return false;
      const p=await get(x),o=x.config;
      if(key==='create')return true;
      if(key==='people'){
        const body=await p.locator('body').innerText();
        const m=body.match(/差旅基础信息[\s\S]*?出差人\s*([^]*?)(?:请确认出差人|添加人员)/);
        return m&&same(m[1].trim().split(/[、，,\n]/),names(x));
      }
      if(key==='details'){
        if(!aligned(await base(p),o))return false;
        return !o.plan?.length||(await c.auditLodging(p,{docNo:x.s.docNo,plan:o.plan})).every(r=>r.status==='ok');
      }
      if(key==='attachment'||key==='attachment-BC'){
        checkFormPair(o);
        const rows=await c.readAttachments(p,x.s.docNo);
        return !missingAttachments(x,rows).length;
      }
      if(key==='payments'){
        const lines=(await c.readPayments(p,x.s.docNo)).lines.filter(r=>r.方式==='对私');
        return same(lines.map(r=>r.收款方+'='+r.金额),plan(x).对私.map(r=>r.姓名+'（'+r.学号+'）='+Number(r.金额)));
      }
      if(key==='final-save')return (await check(x,x.s.review)).ok;
      if(key.startsWith('company-')){
        const b=await c.auditCorporateBank(p,x.s.docNo,o.bankInvoices[Number(key.split('-')[1])]);
        return b.equivalent||b.ok;
      }
      return false;
    },
    async 1(x){
      const mark=read(x,'首次识别批次.json');
      if(mark){
        need(mark.src===x.config.src&&mark.roster===(x.config.roster||null),'已有预检来源不同，需核实批次');
        const a=read(x,'人员总览.json');
        need(a?.对话摘要,'旧预检不完整');
        return [a.对话摘要,a.铁路摘要].filter(Boolean).join('\n');
      }
      need(!read(x,'pipeline-report.json'),'已有历史投送记录，按原单号接续或先查 status');
      return brief(x,'local');
    },
    async 2(x){
      need(read(x,'precheck-gate.json')?.canUpload,'预检拦截，请核实材料');
      checkBatch(x);
      const pre=read(x,'precheck.json').filter(r=>r.verdict==='upload').map(r=>({发票号:r.invoiceNo,金额:r.amount}));
      need(same(pre.map(ticket),batch(x).map(ticket)),'指定票据与预检批次不一致');
      if(!uploads(x)&&!x.s.actions.upload)await x.write('upload',()=>brief(x,'upload'));
      const r=uploads(x);
      need(r?.ok,r?.text||'投送记录缺失，禁止重传');
      return r.text;
    },
    async 3(x){
      if(x.s.docNo){await get(x);return x.s.docNo}
      const b=checkBatch(x),{nextPerson,nextId}=x.config;
      need(nextPerson?.trim(),'缺下一级流转人');
      need(uploads(x)?.ok,'投送结果有变化');
      need(same(b.map(ticket),read(x,'precheck.json').filter(r=>r.verdict==='upload').map(r=>ticket({发票号:r.invoiceNo,金额:r.amount}))),'本批票号或金额已变化');
      const p=await get(x);
      await selectWalletBatch(p,b,{apply:true});
      await x.write('create',async()=>{
        await jumpToReimburse(p,{invoiceNos:b.map(r=>r.发票号),nextPerson,nextId});
        await c.waitClaimLoaded(p);
        const doc=(await p.locator('body').innerText()).match(/单据号\s*[:：]?\s*(CL\d+)/)?.[1];
        need(doc,'建单结果待核实，请从单据管理定位原单号');
        await verify(p,x,doc);opened=doc;x.s.docNo=doc;
      });
      return '已定位 '+x.s.docNo;
    },
    async 4(x){
      const p=await get(x),docNo=x.s.docNo;
      need(names(x).length&&new Set(names(x)).size===names(x).length,'需唯一全量名单');
      need((x.config.parse||[]).every(v=>['行程','住宿'].includes(v)),'解析范围错误');
      for(const section of x.config.parse||[]){
        const key='parse-'+section;
        if(!x.s.actions[key])await x.write(key,()=>c.parseClaimSection(p,docNo,section));
      }
      if(x.config.reconcile&&!x.s.actions.people){
        need(x.config.people?.length||x.config.names?.length,'自动补人需已核实名单 people 或 names');
        const r=await x.write('people',()=>c.reconcileTravelers(p,{docNo,roster:roster(x)}));
        atomic(x.path('人员核对.json'),r);
        need(r.ok,'缺人、重名或名单外人员，查人员核对.json');
      }
      const {text,result}=await routes(p,x);
      x.emit(text);
      need(result.length===names(x).length,'未读全行程');
      x.s.routes=digest(result);
      return null;
    },
    async 5(x){
      const p=await get(x),o=x.config,docNo=x.s.docNo;
      need(o.type&&o.purpose&&Array.isArray(o.subsidies),'待补差旅类型、事由、补助计划');
      const state=await c.readClaimState(p);
      need(!state.tables.hotel||o.plan?.length,'待补逐行住宿地点依据');
      const opts={docNo,plan:o.plan};
      const stays=o.plan?.length?await c.auditLodging(p,opts):[];
      need(!stays.some(r=>r.status==='conflict'),'已有住宿地点冲突');
      const fields=await base(p);
      need(!fields.差旅事由||fields.差旅事由===o.purpose,'原单事由不同，需核实');
      if(!aligned(fields,o)||stays.some(r=>r.status==='missing')){
        await x.write('details',async()=>{
          if(fields.差旅类型!==mapped(o.type))await c.setTravelType(p,docNo,o.type);
          if(fields.差旅事由!==o.purpose)await c.setTravelPurpose(p,o.purpose);
          if(stays.length)await c.fillLodging(p,opts);
          await save(p,x);
          need(aligned(await base(p),o),'基础字段未保存');
          if(stays.length)need((await c.auditLodging(p,opts)).every(r=>r.status==='ok'),'住宿地点未保存');
        });
      }
      const detail=await auditDetails(p,{docNo,batch:batch(x),names:names(x),subsidies:o.subsidies});
      need(!detail.issues.length&&!detail.pending.length,[...detail.issues,...detail.pending].join('、'));
      return '人员、票据、住宿和补助明细已核对';
    },
    async 6(x){
      const o=x.config,docNo=x.s.docNo,p=await get(x),pay=plan(x);
      need(pay&&Array.isArray(pay.对私)&&Array.isArray(pay.对公),'缺支付计划');
      checkFormPair(o);
      need(!o.settlement.preview,'决算预览不能直接上传，请核实经费项目');
      if(o.settlement.expenses&&existsSync(o.settlement.file)){
        need(x.s.settlementPath===o.settlement.file&&x.s.settlementSpec===digest(o.settlement),'决算明细变化或目标已存在，禁止覆盖');
      }
      const bTotal=workbook(o.settlement,true,'B');
      if(o.settlement.expenses){
        x.s.settlementPath=o.settlement.file;x.s.settlementSpec=digest(o.settlement);x.s.settlementHash=sourceId(o.settlement.file);x.save();
      }
      if(o.form?.rows&&existsSync(o.form.file)){
        need(x.s.formPath===o.form.file&&x.s.formSpec===digest([o.form,o.nextPerson,o.nextId,pay]),'制表路径已占用或明细已变化，禁止覆盖，请核实已有表格或更换文件名');
      }
      const total=workbook({...o.form,nextPerson:o.nextPerson,nextId:o.nextId,payments:pay},true);
      if(o.form.rows){
        x.s.formSpec=digest([o.form,o.nextPerson,o.nextId,pay]);x.s.formPath=o.form.file;x.s.formHash=sourceId(o.form.file);x.save();
      }
      need(bTotal===total,'B决算与C报销合计不同，请核实活动和本单的核算范围');
      need(Number((await c.readClaimState(p)).amount?.replaceAll(',',''))===total,'网页总额与表格不符');
      need(new Set(docs(x).map(f=>basename(f))).size===docs(x).length,'待上传文件重名');
      const amounts=[...pay.对私,...pay.对公].map(r=>Math.round(Number(r.金额)*100));
      need(amounts.every(n=>n>0)&&amounts.reduce((a,b)=>a+b,0)===Math.round(total*100),'支付计划与报销表不平');
      need(pay.对公.length===(o.bankInvoices||[]).length,'需逐笔提供对公发票');
      for(const [i,invoiceFile] of (o.bankInvoices||[]).entries()){
        const args={docNo,invoiceFile};
        const seller=c.extractSellerBankInfo(invoiceFile);
        need(pay.对公.filter(r=>r.单位===seller.company).length===1,'发票销方与支付计划不符');
        let ok=false;
        try{const a=await c.auditCorporateBank(p,docNo,invoiceFile);ok=a.ok||a.equivalent}catch{}
        if(!ok){
          const candidate=await c.searchCorporatePayees(p,args);
          need(candidate.status==='unique','对公候选待核实，新增须单独预填并等待本次确认');
          await x.write('company-'+i,async()=>{
            const r=await c.resolveCorporatePayee(p,{...args,apply:true});
            need(r.status==='verified','对公选用未核实');
          });
        }
      }
      const lines=(await c.readPayments(p,docNo)).lines;
      const company=lines.filter(r=>r.方式==='对公');
      need(same(company.map(r=>r.收款方+'='+r.金额),pay.对公.map(r=>r.单位+'='+Number(r.金额))),'对公收款人或金额待核实');
      const privateLines=lines.filter(r=>r.方式==='对私');
      if(!same(privateLines.map(r=>r.收款方+'='+r.金额),pay.对私.map(r=>r.姓名+'（'+r.学号+'）='+Number(r.金额)))){
        need(pay.对私.length&&new Set(pay.对私.map(r=>r.学号)).size===pay.对私.length,'对私身份不唯一');
        await x.write('payments',async()=>{await c.setPaymentAmounts(p,pay.对私);await save(p,x)});
      }
      const paid=await c.auditAmounts(p,docNo,total);
      need(paid.金额一致,paid.异常.join('、'));
      const rows=await c.readAttachments(p,docNo);
      const missing=missingAttachments(x,rows);
      if(missing.length){
        need(missing.every(f=>existsSync(f)),'附件文件缺失');
        await x.write('attachment-BC',async()=>{
          await c.uploadClaimAttachments(p,missing);
          await save(p,x);
          const after=await c.readAttachments(p,docNo);
          need(!missingAttachments(x,after).length,'附件未完整回读');
        });
      }
      return '已核对支付及B、C双表附件，两表合计各 '+total;
    },
    async 7(x){
      const p=await get(x);
      const before=await check(x);
      if(!before.ok){x.emit(summary(before));throw new Pause('整单有差异或待核项，停止最终暂存')}
      if(!x.s.actions['final-save']){
        x.s.review=before.fingerprint;
        await x.write('final-save',()=>save(p,x));
      }
      const after=await check(x,x.s.review);
      const {result,text}=await routes(p,x);
      if(digest(result)!==x.s.routes){after.issues.push('行程发生变化，需重新确认');after.ok=false;x.emit(text)}
      if(!after.ok){x.emit(summary(after));throw new Pause('暂存后复核未通过')}
      x.s.summary=summary(after);
      return {单号:x.s.docNo,...summary(after),状态:'已暂存复核，未提交'};
    }
  };
}
