import {createHash} from 'node:crypto';
import {existsSync,lstatSync,readFileSync,readdirSync,unlinkSync,rmdirSync} from 'node:fs';
import {resolve} from 'node:path';

export function prune(base,host,args){
  if(args.length && (args.length!==1 || args[0]!=='--confirm')) throw Error('用法: prune [--confirm]');
  const other=host==='mac'?'win':'mac';
  const target=other==='mac'?'Mac-arm64':'Windows-x64';
  const manifest=JSON.parse(readFileSync(resolve(base,'portable/universal.json'),'utf8'))[other];
  const roots=['runtime/'+other,'node_modules/@napi-rs/canvas-'+(other==='mac'?'darwin-arm64':'win32-x64-msvc')];
  let bytes=0;
  const files=[],dirs=[];
  function inspect(rel){
    const path=resolve(base,rel);
    const stat=lstatSync(path);
    if(stat.isSymbolicLink())throw Error('检测到链接，取消清理');
    if(stat.isDirectory()){
      for(const name of readdirSync(path))inspect(rel+'/'+name);
      dirs.push(path);
    }else{
      if(!stat.isFile() || !Object.hasOwn(manifest,rel) ||
        createHash('sha256').update(readFileSync(path)).digest('hex')!==manifest[rel])
        throw Error('发现新增或修改的文件，未清理 '+rel);
      files.push(path);
      bytes+=stat.size;
    }
  }
  for(const parent of ['runtime','node_modules','node_modules/@napi-rs']){
    if(lstatSync(resolve(base,parent)).isSymbolicLink())throw Error('目录为链接，取消清理');
  }
  for(const rel of roots)if(existsSync(resolve(base,rel)))inspect(rel);
  if(!files.length){console.log('已仅保留本机运行环境');return;}
  console.log('另一平台 '+target+' 占用 '+(bytes/1048576).toFixed(1)+' MiB');
  if(!args.length){console.log('仅预览，未删除。确认后可执行 prune --confirm。');return;}
  for(const path of files)unlinkSync(path);
  for(const path of dirs)rmdirSync(path);
  console.log('已清理 '+target+' 环境。恢复请重新解压原始 Universal 包。');
}
