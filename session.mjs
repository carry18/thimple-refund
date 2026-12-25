import {launch} from './browser.mjs'
import {configure} from './configure.mjs'
export * as claim from './engine/lib/claim.mjs'
export {selectWalletBatch} from './engine/lib/wallet-selection.mjs'
export {jumpToReimburse} from './engine/lib/claim-jump.mjs'
export async function connect(){
 configure()
 const {loginAndGotoWallet}=await import('./engine/lib/upload.mjs')
 const browser=await launch()
 try{
  const page=await browser.newPage({viewport:{width:1600,height:1000}})
  await loginAndGotoWallet(page)
  return {browser,page}
 }catch(e){await browser.close();throw e}
}
