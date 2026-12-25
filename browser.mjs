import {chromium} from 'playwright'

// Prefer the same browser on both supported platforms. Never change OS defaults.
export async function launch(headless=false){
  for(const channel of ['chrome','msedge',null]){
    try{
      const browser=await chromium.launch(channel?{channel,headless}:{headless})
      console.log('当前浏览器：'+(channel==='chrome'?'Chrome':channel==='msedge'?'Edge':'Chromium'))
      return browser
    }catch{
      if(channel)console.warn((channel==='chrome'?'Chrome':'Edge')+' 启动失败，尝试备用浏览器')
    }
  }
  throw Error('未能启动浏览器，请检查 Chrome 或 Edge 是否可用。本地预检不受影响。')
}
