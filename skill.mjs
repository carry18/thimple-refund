import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {status,save} from './account.mjs'
import {configure} from './configure.mjs'
const root=import.meta.dirname,outRoot=path.join(os.homedir(),'THimple-Results')
const [mode,arg,roster]=process.argv.slice(2)
function fingerprint(d){
 const h=createHash('sha256')
 function scan(folder){
  for(let item of fs.readdirSync(folder,{withFileTypes:true})){
   if(item.name.startsWith('.'))continue
   let f=path.join(folder,item.name)
   if(item.isSymbolicLink()||f===outRoot||/[\r\n]/.test(f))throw Error('请单独选择材料目录，勿包含链接、结果目录或换行文件名。')
   if(item.isDirectory())scan(f)
   else if(item.isFile())h.update(f).update(fs.readFileSync(f))
  }
 }
 scan(d);return h.digest('hex')
}
function run(){
 if(mode==='space'||mode==='prune')return import('./prune.mjs').then(m=>m.unused(mode==='prune'&&arg==='--confirmed'))
 const account=status()
 if(mode==='prepare'){console.log(configure()?'本机配置就绪':'本次可手动登录');return}
 if(mode==='wallet'&&!arg){
  const out=fs.mkdtempSync(path.join(os.tmpdir(),'thimple-wallet-'))
  process.env.WSBX_STATE_DIR=out;process.env.WSBX_NO_HEAL='1'
  return import('./session.mjs').then(async m=>{const {browser}=await m.connect();try{console.log('已进入我的票夹，未操作票据')}finally{await browser.close()}})
 }
 if(mode==='doctor'){
  for(let dep of ['playwright','pdfjs-dist/legacy/build/pdf.mjs','read-excel-file/node','tesseract.js','@napi-rs/canvas'])import.meta.resolve(dep)
  console.log(JSON.stringify({platform:process.platform,arch:process.arch,node:process.version,account}))
  return
 }
 if(mode==='configure'){console.log(configure(true)?'账号配置已保存':'未更改配置');return}
 if(mode==='clear'){save({},true);console.log('已清除本机配置');return}
 if(!arg||!['local','upload','status','wallet'].includes(mode))throw Error('需要操作名和目录路径')
 const local=mode==='local'
 const out=local?path.join(outRoot,new Date().toISOString().replace(/[:.]/g,'-')):path.resolve(arg)
 if(path.dirname(out)!==outRoot)throw Error('请使用 local 返回的独立结果目录')
 if(local){fs.mkdirSync(outRoot,{recursive:true,mode:0o700});fs.mkdirSync(out,{mode:0o700})}
 console.log('结果目录',out)
 Object.assign(process.env,{WSBX_STATE_DIR:out,WSBX_TMP_DIR:path.join(out,'tmp'),WSBX_OCR:'tesseract',WSBX_NO_HEAL:'1',AUTO_FILL:'0',PROBE:'1'})
 const read=f=>JSON.parse(fs.readFileSync(path.join(out,f+'.json')))
 const write=(f,x)=>fs.writeFileSync(path.join(out,f+'.json'),JSON.stringify(x,null,2),{mode:0o600})
 function call(f,...args){
  const result=spawnSync(process.execPath,[path.join(root,'engine',f+'.mjs'),...args],{cwd:out,stdio:'inherit',windowsHide:true})
  if(result.status!==0)throw Error('流程中断，请核对本批状态后继续')
 }
 if(mode==='wallet')return import('./session.mjs').then(async m=>{
  const {browser}=await m.connect()
  try{console.log('已进入我的票夹，未操作票据')}finally{await browser.close()}
 })
 if(local){
  const dir=fs.realpathSync(arg),stamp=fingerprint(dir)
  let files=fs.readdirSync(dir).filter(f=>!/^([.~])/.test(f)&&/名单|统计|名册/.test(f)&&/\.(xlsx|csv|xlsm)$/i.test(f))
  if(!roster&&files.length>1)throw Error('请从多份名单中指定本批统计表')
  let file=roster?path.resolve(roster):files.length?path.join(dir,files[0]):null
  const argv=[dir,...(file?['--roster',file]:[])]
  call('pipeline',...argv,'--dry-run')
  call('precheck-manifest',out)
  const rows=read('precheck'),gate=read('precheck-gate')
  const missing=fs.readFileSync(path.join(out,'投送清单.csv'),'utf8').split('\n').some(r=>r.includes('",,')&&r.includes(',发票源文件,'))
  const numbers=rows.map(r=>r.invoiceNo)
  const allowed=!!(rows.length&&gate.canUpload&&new Set(numbers).size===rows.length&&!missing&&rows.every(r=>r.verdict==='upload'&&r.pages===1&&r.amount>0&&r.invoiceNo))
  write('batch',{argv,stamp,allowed,numbers,rosterStamp:file?createHash('sha256').update(fs.readFileSync(file)).digest('hex'):null})
  console.log(JSON.stringify({count:rows.length,allowed,people:read('行程人')}))
  return
 }
 if(mode==='upload'){
  const {argv,stamp,allowed,numbers,rosterStamp}=read('batch')
  if(!allowed||!read('precheck-gate').canUpload||stamp!==fingerprint(argv[0])||(rosterStamp&&rosterStamp!==createHash('sha256').update(fs.readFileSync(argv[2])).digest('hex')))throw Error('未通过预检或材料变更，请重新预检')
  if(fs.existsSync(path.join(out,'approved.json')))throw Error('该批次已启动过上传，请先只读复核，避免重复上传')
  if(account!=='ready')configure()
  fs.writeFileSync(path.join(out,'approved.json'),JSON.stringify(numbers),{flag:'wx',mode:0o600})
  call('pipeline',...argv)
 }
 call('upload-status','--out',out)
 call('make-check-list','--out',out)
}
try{await run()}catch(e){console.error(e.message);process.exitCode=1}
