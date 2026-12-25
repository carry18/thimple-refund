import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
const dir=path.join(os.homedir(),'.thimple-refund')
export const envPath=path.join(dir,'.env')
function init(){
 fs.mkdirSync(dir,{recursive:true,mode:0o700})
 if(!fs.lstatSync(dir).isDirectory())throw Error('配置目录不可用')
 if(process.platform!=='win32')fs.chmodSync(dir,0o700)
 try{fs.writeFileSync(envPath,'INFO_USER=\nINFO_PASS=\n',{flag:'wx',mode:0o600})}
 catch(e){if(e.code!=='EEXIST')throw e}
 let f=fs.lstatSync(envPath)
 if(!f.isFile()||f.nlink!==1)throw Error('配置文件不可用')
 if(process.platform!=='win32')fs.chmodSync(envPath,0o600)
}
export function readAccount(){
 init()
 let values={}
 for(let line of fs.readFileSync(envPath,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)){
  let m=line.match(/^\s*(INFO_USER|INFO_PASS)\s*=(.*)$/)
  if(m)values[m[1]]=m[2]
 }
 let user=values.INFO_USER?.trim(),pass=values.INFO_PASS
 return user&&pass?.trim()?{user,pass}:null
}
export function status(){
 try{return readAccount()?'ready':'empty'}catch{return 'error'}
}
export function save({user,pass},clear=false){
 init()
 if(!clear&&(typeof user!=='string'||typeof pass!=='string'||!user.trim()||!pass.trim()||/[\r\n\0]/.test(user+pass)))throw Error('invalid')
 let tmp=path.join(dir,randomUUID()+'.tmp')
 try{
  fs.writeFileSync(tmp,'INFO_USER='+(clear?'':user.trim())+'\nINFO_PASS='+(clear?'':pass)+'\n',{flag:'wx',mode:0o600})
  fs.renameSync(tmp,envPath)
 }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
}
