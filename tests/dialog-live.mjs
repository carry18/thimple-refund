// Real wallet UI only; no input files, save, confirm, or submit actions.
import assert from 'node:assert/strict'
import {closeUploadDialog} from '../engine/lib/uploadOne.mjs'
import {layer,dismiss,uploadLayer,currentLayer} from '../engine/lib/dialog.mjs'
import {closeDrawer} from '../engine/lib/verify.mjs'
import {findLoc} from '../engine/lib/sel.mjs'
export async function run(page){
  assert.equal(new URL(page.url()).pathname,'/wsyy/fpgl')
  assert.equal(await currentLayer(page),null)
  const opener=await findLoc(page,'upload.opener')
  await opener.loc.click()
  const box=await uploadLayer(page)
  await page.waitForTimeout(800)
  for(const [width,height] of [[1280,720],[1024,600],[1600,1000]]){
    await page.setViewportSize({width,height})
    await page.waitForTimeout(650)
    const info=await box.evaluate(e=>{
      const visible=[...e.querySelectorAll('button')].filter(b=>b.offsetWidth&&b.innerText.trim()==='确定')
      const r=visible[0]?.getBoundingClientRect()
      return {width:innerWidth,height:innerHeight,zoom:getComputedStyle(e).zoom,count:visible.length,
        inside:!!r&&r.bottom<=innerHeight&&r.top>=0&&r.left>=0&&r.right<=innerWidth,
        unobscured:!!r&&visible[0].contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
    })
    console.log(info)
    assert.ok(info.count===1&&info.inside&&info.unobscured)
    if(height===1000)assert.equal(Number(info.zoom),1)
  }
  assert.ok(await closeUploadDialog(page,{emptyProbe:true}))
  assert.equal(await currentLayer(page),null)
  console.log('空白上传窗口已关闭')
  const row=page.locator('.el-table__fixed-right tr:visible').filter({hasText:'明细及附件'}).first()
  await row.waitFor({timeout:18000})
  const link=await findLoc(row,'drawer.openLink')
  await link.loc.click()
  const dr=await layer(page,'.el-drawer')
  await page.waitForTimeout(1000)
  const add=await findLoc(dr,'upload.dragEntry')
  await add.loc.click()
  const child=await layer(page,'.el-dialog',/上传/)
  await page.waitForTimeout(800)
  await assert.rejects(dismiss(page,dr),/覆盖/)
  assert.ok(await dismiss(page,child))
  assert.ok(await dr.isVisible())
  assert.ok(await closeDrawer(page))
  assert.equal(await currentLayer(page),null)
  await opener.loc.click({trial:true,timeout:5000})
  console.log('嵌套弹窗、底层误关拦截、遮罩清理通过')
}
if(process.argv.includes('--live')){
  process.env.WSBX_NO_HEAL='1'
  const {connect}=await import('../session.mjs')
  const {browser,page}=await connect()
  try{await run(page)}finally{await browser.close()}
}
