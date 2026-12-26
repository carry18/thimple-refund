// One journal per output directory. Only JSON summaries survive between runs.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,existsSync,mkdirSync,readdirSync,statSync,unlinkSync,realpathSync} from 'node:fs';
import {resolve,relative,join,sep} from 'node:path';
export const stages=['本地识别','投送入夹','建单','人员行程','差旅明细','支付附件','整单复核'];
export const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const json=f=>JSON.parse(readFileSync(f,'utf8'));
export function atomic(file,value){
  const tmp=file+'.'+process.pid+'.tmp';
  writeFileSync(tmp,JSON.stringify(value,null,2),{mode:0o600,flush:true});
  renameSync(tmp,file);
}
export function sourceId(source,roster){
  const hash=createHash('sha256');
  function add(f){
    const st=statSync(f);
    if(st.isDirectory()){
      for(const e of readdirSync(f,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
        if(e.name==='.DS_Store'||e.name.startsWith('._'))continue;
        if(e.isSymbolicLink())throw Error('材料目录含链接，需核实范围');
        add(join(f,e.name));
      }
    }else if(st.isFile()){
      hash.update(JSON.stringify([f,st.size])).update(readFileSync(f));
    }
  }
  if(source)add(source);
  if(roster)add(roster);
  return hash.digest('hex');
}
export function status(s){
  return {单号:s.docNo,已完成:stages.filter((_,i)=>s.done[i+1]),待核写入:s.pending?.key,
    下一步:s.pending?'先只读查明写入结果':s.pause||stages.find((_,i)=>!s.done[i+1])||'已完成，未提交'};
}
export class Pause extends Error {}
export function need(test,reason){if(!test)throw new Pause(reason)}
export async function execute(opts,handlers){
  const {out,through=7,apply=false,shown=false,config={},audit=false}=opts;
  if(!Number.isInteger(through)||through<1||through>7)throw Error('阶段须为 1–7');
  if(config.docNo&&!/^CL\d+$/.test(config.docNo))throw Error('单号格式错误');
  mkdirSync(out,{recursive:true,mode:0o700});
  const path=n=>resolve(out,n),file=path('workflow-state.json'),lock=path('.workflow.lock');
  if(existsSync(lock)){
    const pid=Number(readFileSync(lock,'utf8'));
    if(!Number.isSafeInteger(pid)||pid<=0)throw Error('进度锁异常');
    try{process.kill(pid,0);throw Error('此批次正在执行')}catch(e){if(e.code!=='ESRCH')throw e}
    unlinkSync(lock);
  }
  writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});
  try{
    const s=existsSync(file)?json(file):{version:1,done:{},actions:{}};
    if(s.version!==1)throw Error('进度文件版本不兼容');
    const save=()=>{if(!audit)atomic(file,s)};
    const doc=config.docNo||s.docNo;
    if(s.docNo&&s.docNo!==doc)throw Error('单号与此批次不一致');
    if(audit&&!doc)throw Error('只读核验需要原单号');
    const ctx={s,path,config,apply:apply&&!audit,audit,save,emit:opts.emit||console.log};
    if(audit){s.docNo=doc;return await handlers.audit(ctx)}
    const src=config.src&&realpathSync(config.src);
    if(src){
      const rel=relative(src,realpathSync(out));
      if(!rel||(!rel.startsWith('..'+sep)&&rel!=='..'))throw Error('输出目录必须独立于材料目录');
    }
    if(!src&&!doc)throw Error('缺材料目录 src 或原单号 docNo');
    const source=src?sourceId(src,config.roster):null;
    if(s.source&&source!==s.source)throw Error('材料或名单变化，暂停；先核对原单和增量，不自动重传');
    s.source=source;
    if(doc&&!s.docNo){
      if(!apply)throw Error('已有原单请用 --audit 只读核验或 --apply 接续');
      if(s.pending&&!['create','upload'].includes(s.pending.key))throw Error('存在结果未知的动作');
      await handlers.verify({...ctx,doc});
      s.docNo=doc;
      for(let i=1;i<=3;i++)s.done[i]='原单接续';
      delete s.pending;
    }
    const dependencies=[path('支付计划.json'),...(config.bankInvoices||[]),...(config.attachments||[]),config.form?.rows?null:config.form?.file,config.settlement?.expenses?null:config.settlement?.file].filter(f=>f&&existsSync(f));
    const hashes={
      4:digest([config.people,config.names,config.parse,config.reconcile,config.batch]),
      5:digest([config.type,config.purpose,config.plan,config.subsidies]),
      6:digest(['BC-representative',config.nextPerson,config.nextId,config.settlement,config.payments,config.form,config.attachments,config.bankInvoices,config.files,dependencies.map(f=>sourceId(f))])
    };
    const changed=[4,5,6].find(i=>s.hashes&&s.hashes[i]!==hashes[i])||(!s.hashes&&s.done[6]?6:null);
    if(changed&&s.pending)throw Error('先按原配置核实未完成写入');
    if(changed){
      for(let i=changed;i<=7;i++)delete s.done[i];
      delete s.review;delete s.summary;delete s.actions['final-save'];
    }
    s.hashes=hashes;
    if(config.form?.rows&&s.formHash){
      if(s.formPath===config.form.file&&(!existsSync(config.form.file)||sourceId(config.form.file)!==s.formHash))throw Error('报销表已变化，请核实后使用独立版本');
    }
    if(config.settlement?.expenses&&s.settlementPath===config.settlement.file&&s.settlementHash&&
       (!existsSync(s.settlementPath)||sourceId(s.settlementPath)!==s.settlementHash))throw Error('决算表已变化，需核实版本');
    delete s.pause;
    save();
    ctx.write=async(key,fn)=>{
      need(ctx.apply,'写操作需 --apply');
      need(!s.pending,'有未核实的写入');
      need(!s.actions[key],'动作已执行，需核实页面差异 '+key);
      s.pending={key,at:new Date().toISOString()};save();
      const result=await fn();
      s.actions[key]=true;delete s.pending;save();
      return result;
    };
    try{
      if(s.pending){
        const key=s.pending.key;
        need(apply,'待查写入结果，请以 --apply 接续或 --audit 只读核实');
        if(await handlers.recover(ctx,key)){
          s.actions[key]=true;delete s.pending;save();
        }else throw new Pause(key+' 结果未知，禁止重放。核实实际记录后接续');
      }
      for(let i=1;i<=through;i++){
        if(s.done[i])continue;
        if(i===2&&!s.shown){
          need(shown&&s.done[1],'请先在对话展示人员与行程，随后加 --shown');
          s.shown=true;save();
        }
        need(i===1||apply,'继续填报需 --apply；只读整单用 --audit');
        ctx.stage=i;
        const report=await handlers[i](ctx);
        s.done[i]=new Date().toISOString();save();
        if(report)ctx.emit(report);
        if(i===1&&through>1&&!s.shown)throw new Pause('请先在对话展示人员与行程，随后加 --shown');
      }
    }catch(e){
      s.pause=e instanceof Pause?e.message:'阶段 '+(ctx.stage||'接续')+' 未完成，请查本地错误';
      save();
      if(!(e instanceof Pause))throw e;
    }
    return status(s);
  }finally{unlinkSync(lock)}
}
