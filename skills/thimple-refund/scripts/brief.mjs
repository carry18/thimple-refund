#!/usr/bin/env node
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,existsSync,mkdirSync,openSync,closeSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {uploadSummary} from './lib/brief.mjs';
const [mode,src,out,roster]=process.argv.slice(2);
if(!['local','upload','status'].includes(mode)||!src||!out)throw Error('brief.mjs local|upload|status 材料目录 输出目录 [名单]');
const path=n=>resolve(out,n), read=n=>JSON.parse(readFileSync(path(n),'utf8'));
const mark='首次识别批次.json';
const batch={src:resolve(src),roster:roster?resolve(roster):null};
if(mode!=='status'){
  mkdirSync(out,{recursive:true});
  if(mode==='upload'){
    if(JSON.stringify(read(mark))!==JSON.stringify(batch)||!read('precheck-gate.json').canUpload)throw Error('需使用同批材料和名单，先完成 local 预检并在对话展示');
    if(existsSync(path('pipeline-report.json')))throw Error('已有上传记录，先用 status 核实，避免重复上传');
  }
  const log=path(mode+'-'+Date.now()+'.log');
  const fd=openSync(log,'wx',0o600),start=Date.now();
  try{
    const args=[fileURLToPath(new URL('./e2e.mjs',import.meta.url)),batch.src,'--out',resolve(out),'--steps',mode==='local'?'local':'upload,status'];
    if(roster)args.push('--roster',batch.roster);
    const r=spawnSync(process.execPath,args,{env:{...process.env,AUTO_FILL:'0',STRICT:'1',ROSTER:batch.roster||'',DRY:'',SAMPLE:''},stdio:['ignore',fd,fd]});
    if(r.status!==0)throw Error('执行失败，请检查 '+log);
  }finally{closeSync(fd);}
  const produced=path(mode==='local'?'人员总览.json':'pipeline-report.json');
  if(!existsSync(produced)||statSync(produced).mtimeMs<start-5)throw Error('缺少本次结果，检查预检门及日志 '+log);
  if(mode==='local'){
    const local=read('人员总览.json');
    console.log(local.对话摘要);
    if(local.铁路摘要)console.log('铁路预览（其他交通另核）\n'+local.铁路摘要);
    const gate=read('precheck-gate.json');
    const pre=read('precheck.json');
    console.log('预检 '+pre.length+' 张，拦截 '+gate.blocked+' 张。'+(gate.canUpload?'对话展示名单与行程后继续上传':'暂停上传，核实缺件或拦截项'));
    for(const h of gate.hardMissing||[])console.log(h.replace(/\d{6,}/g,'***'));
    for(const v of pre.filter(v=>v.verdict!=='upload').slice(0,8))console.log(String(v.invoiceNo||'?').slice(-6),v.verdict);
    const hints=readFileSync(log,'utf8').split('\n').filter(x=>x.includes('低置信/未匹配材料'));
    if(hints.length)console.log(hints.at(-1).replace(/\d{6,}/g,'***'));
    writeFileSync(path(mark),JSON.stringify(batch),{mode:0o600});
    process.exit(0);
  }
}
console.log(uploadSummary(read('precheck.json'),read('pipeline-report.json'),existsSync(path('recheck-report.json'))?read('recheck-report.json'):[],read('precheck-gate.json')));
