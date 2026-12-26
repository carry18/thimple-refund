#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {dirname,resolve} from 'node:path';
import {existsSync} from 'node:fs';
import {execute,json,status} from './lib/workflow.mjs';
import {makeSteps} from './lib/workflow-steps.mjs';
process.umask(0o077);
const steps=makeSteps();
const print=v=>console.log(typeof v==='string'?v:JSON.stringify(v));
try{
  const {values:v,positionals:p}=parseArgs({allowPositionals:true,options:{
    through:{type:'string'},apply:{type:'boolean'},shown:{type:'boolean'},
    audit:{type:'boolean'},status:{type:'boolean'},help:{type:'boolean'}
  }});
  if(v.help||!p.length)print('node workflow.mjs 批次.json [--through 1..7] [--shown] [--apply] | --status | --audit');
  else{
    if(p.length!==1||[v.status,v.audit,v.apply].filter(Boolean).length>1)throw Error('仅接受一个批次，模式互斥');
    const config=json(p[0]),abs=f=>resolve(dirname(p[0]),f);
    if(!config.out)throw Error('缺 out');
    const out=abs(config.out),file=resolve(out,'workflow-state.json');
    if(v.status){
      const s=existsSync(file)?json(file):{done:{}};
      print({...status(s),核验:s.summary});
    }else{
      for(const k of ['src','roster'])if(config[k])config[k]=abs(config[k]);
      for(const k of ['attachments','bankInvoices'])if(config[k])config[k]=config[k].map(abs);
      for(const entry of [config.form,config.settlement])if(entry?.file)entry.file=abs(entry.file);
      const r=await execute({config,out,apply:v.apply,shown:v.shown,audit:v.audit,
        through:Number(v.through??(v.apply?7:1)),emit:print},steps);
      print(r);
      if(r.ok===false||r.待核写入||(!v.audit&&v.apply&&r.已完成.length<Number(v.through??7)))process.exitCode=2;
    }
  }
}catch(e){
  console.error(e.message.split('\n')[0].replace(/\d{6,}/g,'***'));
  process.exitCode=1;
}finally{await steps.close()}
