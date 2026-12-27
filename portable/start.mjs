import {spawnSync} from 'node:child_process';
import {resolve,delimiter} from 'node:path';
import {existsSync,copyFileSync,chmodSync,mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
const base=resolve(import.meta.dirname,'..'), scripts=resolve(base,'scripts');
const win=process.platform==='win32';
const bin=resolve(base,win?'runtime/python':'runtime/python/bin');
const state=resolve(homedir(),'.thimple-refund');
const env={...process.env,PATH:[resolve(base,'runtime'),bin,process.env.PATH].join(delimiter),
  PYTHONUTF8:'1',PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1',WSBX_OCR:'tesseract'};
delete env.PYTHONHOME;
delete env.PYTHONPATH;
env.WSBX_ENV_FILE ||= resolve(state,'.env');
env.WSBX_STATE_DIR ||= state;
mkdirSync(env.WSBX_STATE_DIR,{recursive:true,mode:0o700});
const [cmd='doctor.mjs',...args]=process.argv.slice(2);
if(cmd==='configure'){
  const path=env.WSBX_ENV_FILE;
  if(!existsSync(path)){
    copyFileSync(resolve(scripts,'.env.example'),path,1);
    chmodSync(path,0o600);
  }
  console.log(path);
  process.exit(spawnSync(win?'notepad.exe':'open',win?[path]:['-e',path],{stdio:'inherit'}).status??1);
}
const py=cmd.endsWith('.py');
const exe=py?resolve(bin,win?'python.exe':'python3.12'):process.execPath;
const result=spawnSync(exe,[cmd.startsWith('-')?cmd:resolve(scripts,cmd),...args],{stdio:'inherit',env,cwd:scripts});
if(result.error) throw result.error;
process.exit(result.status??1);
