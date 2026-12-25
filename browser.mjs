import {chromium} from 'playwright'
export async function launch(headless=false){
 for(let channel of process.platform==='win32'?['msedge','chrome']:['chrome','msedge']){
  try{return await chromium.launch({channel,headless})}catch{}
 }
 try{return await chromium.launch({headless})}catch{throw Error('真实上传需要 Edge 或 Chrome。离线预检不受影响。')}
}
