import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {unzipSync} from 'fflate'
let cache=new Map()
export function tool(cmd,args,opts={}){
 if(cmd==='mkdir'){fs.mkdirSync(args.at(-1),{recursive:true});return ''}
 if(cmd==='unzip'){
  let dir=path.resolve(args.at(-1)),total=0
  let entries=unzipSync(fs.readFileSync(args[2]),{filter:f=>{total+=f.originalSize;if(total>100e6)throw Error('文件过大');return /\.xml$/i.test(f.name)}})
  for(let [name,data] of Object.entries(entries)){
   let dst=path.resolve(dir,name)
   if(!dst.startsWith(dir+path.sep)||name.includes(':'))throw Error('非法路径')
   fs.mkdirSync(path.dirname(dst),{recursive:true});fs.writeFileSync(dst,data)
  } return ''
 }
 let key=JSON.stringify([cmd,args])
 if(!opts.input && cache.has(key))return cache.get(key)
 let result=execFileSync(process.execPath,[path.join(import.meta.dirname,'convert.mjs'),cmd,...args],{encoding:'utf8',timeout:150000,maxBuffer:32e6,windowsHide:true,input:opts.input,stdio:['pipe','pipe','inherit']})
 if(!opts.input && ['pdftotext','pdfinfo','xlsx'].includes(cmd))cache.set(key,result)
 return result
}
