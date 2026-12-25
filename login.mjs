import {readAccount} from './account.mjs'
const official=page=>new URL(page.url()).origin==='https://id.tsinghua.edu.cn'
export async function tryLogin(page){
 if(!official(page))return false
 const auth=readAccount()
 if(!auth)return false
 try{
  let field=page.locator('#i_pass:visible,input[type=password]:visible').first()
  if(!await field.isVisible()){
   let tab=page.getByText(/^(用户)?密码登录$/).first()
   if(await tab.isVisible()&&official(page))await tab.click({timeout:1500})
   await field.waitFor({state:'visible',timeout:5000})
  }
  if(!official(page))return false
  const u=await page.locator('#i_user:visible,input[name=username]:visible').first().elementHandle({timeout:2500})
  const pw=await field.elementHandle({timeout:2000})
  if(!official(page)||await pw.getAttribute('type')!=='password'||await pw.inputValue())return false
  if(await u.inputValue()&&await u.inputValue()!==auth.user)return false
  await u.fill(auth.user,{timeout:2500})
  if(!official(page))return false
  await pw.fill(auth.pass,{timeout:2500})
  await page.waitForTimeout(400)
  if(!official(page))return true
  if(await page.locator('input:visible').evaluateAll(es=>es.some(e=>/captcha|验证码|动态口令/i.test([e.id,e.name,e.placeholder].join(' ')))))return true
  const button=await page.evaluateHandle(()=>[...document.querySelectorAll('button,input[type=submit],a')].find(e=>e.getClientRects().length&&/^登\s*录$/.test((e.innerText||e.value||'').trim())))
  if(official(page)&&button.asElement())await button.asElement().click({timeout:3000}).catch(()=>{})
  return true
 }catch{return false}
}
