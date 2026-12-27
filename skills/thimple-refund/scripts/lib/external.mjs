// Optional adapter shipped only in the standalone archives.
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const adapter = new URL('../../portable/bridge.mjs', import.meta.url);
export const bundled=existsSync(adapter);
const bridge=bundled ? await import(adapter) : null;
const universal=existsSync(new URL('../../portable/universal.json',import.meta.url));
const runtime=new URL('../../runtime/'+(universal?(process.platform==='win32'?'win/':'mac/'):'') ,import.meta.url);
export const python=bundled ? fileURLToPath(new URL(process.platform==='win32'
  ? 'python/python.exe' : 'python/bin/python3.12', runtime)) : 'python3';
export function execute(cmd,args,opts) {
  if (bundled && ['pdftotext','pdfinfo','pdftoppm','tesseract','unzip','mkdir'].includes(cmd))
    return bridge.tool(cmd,args,opts);
  return execFileSync(cmd==='python3'?python:cmd,args,opts);
}
