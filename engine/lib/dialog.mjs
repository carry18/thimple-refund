// Only the reimbursement site. Never change the SSO page or globally zoom the document.
function attach() {
  if (location.origin !== 'https://wsbx.tsinghua.edu.cn' || window !== top || window.__thimpleUI) return
  const selector='.el-dialog,.el-drawer,.el-message-box,[role="dialog"],[role="alertdialog"]'
  const visible=e=>e.getClientRects().length && getComputedStyle(e).visibility==='visible' && !e.closest('[aria-hidden="true"]')
  const layers=()=>[...document.querySelectorAll(selector)].filter(e=>visible(e)&&
    (e.matches('.el-dialog,.el-drawer,.el-message-box')||!e.querySelector('.el-dialog,.el-drawer,.el-message-box')))
  function order(e){
    let z=0
    for(let n=e;n&&n!==document.body;n=n.parentElement)z=Math.max(z,Number(getComputedStyle(n).zIndex)||0)
    return z
  }
  const original=new WeakMap()
  function fit(e){
    const old=original.get(e)
    if(old)for(const [k,v] of Object.entries(old))e.style[k]=v
    else original.set(e,{zoom:e.style.zoom,marginTop:e.style.marginTop,maxWidth:e.style.maxWidth,maxHeight:e.style.maxHeight,overflow:e.style.overflow})
    if(!visible(e))return
    const r=e.getBoundingClientRect(),drawer=e.matches('.el-drawer')
    const w=innerWidth-(drawer?0:12),h=innerHeight-(drawer?0:16)
    const width=Math.max(r.width,e.scrollWidth)
    const height=Math.max(r.height,e.scrollHeight)
    if(!drawer && r.bottom>innerHeight-6 && r.top>8 && e.matches('.el-dialog'))e.style.marginTop='8px'
    const t=Math.max(0,e.getBoundingClientRect().top-8)
    const factor=Math.min(1,w/width,(h-t)/height)
    if(factor<0.998){
      const zoom=Math.max(.67,Math.floor(factor*100)/100)
      e.style.zoom=String(zoom)
      const rect=e.getBoundingClientRect()
      if(rect.bottom>innerHeight+1||e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2){
        e.style.maxWidth=(w/zoom)+'px'
        e.style.maxHeight=Math.max(100,(innerHeight-Math.max(0,rect.top)-6)/zoom)+'px'
        e.style.overflow='auto'
      }
    }
  }
  let timer,id=0
  function update(){
    clearTimeout(timer)
    const items=layers().sort((a,b)=>order(a)-order(b))
    for(const e of items){
      if(!e.dataset.thimpleLayer)e.dataset.thimpleLayer=String(++id)
      fit(e)
    }
    return items.at(-1)?.dataset.thimpleLayer||null
  }
  function schedule(){clearTimeout(timer);timer=setTimeout(update,90)}
  const watch=()=>{
    const observer=new MutationObserver(changes=>{
      if(changes.some(m=>m.type==='childList'||m.attributeName!=='style'||!original.has(m.target)))schedule()
    })
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','aria-hidden']})
    for(const ev of ['resize','transitionend','animationend'])addEventListener(ev,schedule,true)
    update()
  }
  window.__thimpleUI={update}
  if(document.body)watch();else addEventListener('DOMContentLoaded',watch,{once:true})
}
const registered=new WeakSet()
export async function installDialogs(page){
  if(!registered.has(page)){await page.addInitScript(attach);registered.add(page)}
  await page.evaluate(attach)
}
export async function currentLayer(page){
  const id=await page.evaluate(()=>window.__thimpleUI?.update())
  return id?page.locator('[data-thimple-layer="'+id+'"]'):null
}
export async function layer(page,selector,title,timeout=5000){
  const until=Date.now()+timeout
  do{
    const box=await currentLayer(page)
    if(box && await box.evaluate((e,sel)=>e.matches(sel),selector,{timeout:800}).catch(()=>false)
       && (!title||title.test(await box.innerText({timeout:800}))))return box
    await page.waitForTimeout(100)
  }while(Date.now()<until)
  throw Error('未找到预期的最上层窗口，未执行操作')
}
export const uploadLayer=page=>layer(page,'.el-dialog,[role=dialog]',/上传|拖拽/)
async function assertTop(page,box){
  const top=await currentLayer(page)
  if(!top||!await box.and(top).count())throw Error('目标窗口已变化或被其他弹窗覆盖')
}
export async function waitClosed(page,box,timeout=5500){
  await box.waitFor({state:'hidden',timeout}).catch(()=>{throw Error('窗口仍打开，请检查必填项或提示。未重复点击。')})
  await page.waitForFunction(()=>![...document.querySelectorAll('.v-modal,.el-overlay,.el-dialog__wrapper,.el-loading-mask')].some(e=>{
    if(!e.getClientRects().length||getComputedStyle(e).pointerEvents==='none')return false
    return ![...document.querySelectorAll('.el-dialog,.el-drawer,.el-message-box,[role=dialog]')].some(d=>d.getClientRects().length)
  }),null,{timeout:3000}).catch(()=>{throw Error('窗口已关闭，但遮罩尚未消失')})
}
export async function action(page,box,label){
  await assertTop(page,box)
  const buttons=box.locator('button:visible,[role=button]:visible').filter({hasText:new RegExp('^\\s*'+[...label].join('\\s*')+'\\s*$')})
  if(await buttons.count()!==1)throw Error('当前窗口可见的「'+label+'」按钮不唯一')
  await buttons.scrollIntoViewIfNeeded({timeout:2500})
  await assertTop(page,box)
  await buttons.click({timeout:5000})
  await waitClosed(page,box)
}
// Never use a confirmation, save, Escape, coordinate click or reload to dismiss an unknown window.
export async function dismiss(page,box){
  await assertTop(page,box)
  const plain=box.locator('button:visible,[role=button]:visible').filter({hasText:/^\s*(取\s*消|关\s*闭)\s*$/})
  const header=box.locator('.el-dialog__headerbtn:visible,.el-drawer__close-btn:visible,.el-message-box__headerbtn:visible,button[aria-label="关闭"]:visible,button[title="关闭"]:visible')
  const icon=box.locator('.el-dialog__header .fq-icon-close:visible,.el-dialog__header .el-icon-close:visible')
  for(const candidate of [plain,header,icon]){
    const n=await candidate.count()
    if(!n)continue
    if(n>1)throw Error('存在多个关闭按钮，停止操作')
    await assertTop(page,box)
    await candidate.click({timeout:4000})
    await waitClosed(page,box)
    return true
  }
  return false
}
