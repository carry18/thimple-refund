import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
export function unused(remove=false){
 const root=import.meta.dirname,os=process.platform+'-'+process.arch
 const other={'darwin-arm64':'win32-x64','win32-x64':'darwin-arm64'}[os]
 if(!other)throw Error('当前平台不支持清理')
 const current=path.join(root,'runtime',os,os==='win32-x64'?'node.exe':'node')
 if(fs.realpathSync(current)!==fs.realpathSync(process.execPath))throw Error('请使用本包内置 Node')
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'runtime.json')))
 const files=[]
 for(let rel of ['runtime/'+other,'node_modules/@napi-rs/canvas-'+(other==='win32-x64'?'win32-x64-msvc':'darwin-arm64')]){
  const dir=path.join(root,rel)
  if(!fs.existsSync(dir))continue
  if(fs.realpathSync(dir)!==path.join(fs.realpathSync(root),rel)||fs.lstatSync(dir).isSymbolicLink())throw Error('目录包含链接，已停止')
  for(let name of fs.readdirSync(dir)){
   const f=path.join(dir,name)
   if(!fs.lstatSync(f).isFile()||createHash('sha256').update(fs.readFileSync(f)).digest('hex')!==manifest[rel+'/'+name])throw Error('有新增或修改的文件，已停止')
   files.push(f)
  }
 }
 let size=files.reduce((v,f)=>v+fs.statSync(f).size,0)
 if(remove){for(const f of files)fs.unlinkSync(f);for(const d of new Set(files.map(f=>path.dirname(f))))fs.rmdirSync(d)}
 console.log(JSON.stringify({current:os,other,bytes:size,removed:remove}))
}
