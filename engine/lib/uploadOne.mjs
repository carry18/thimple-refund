import {action,layer,dismiss,currentLayer} from './dialog.mjs'
// 在已登录的页面上上传一张票据，等验真终态并返回判定
// 定位与判定原文全部走 selectors.json；未知原文记入 输出/unmatched-patterns.jsonl，不猜测归类
import { findLoc, cssCandidates, recordUnmatched } from './sel.mjs';
import { classifyVerdict } from './verdict.mjs';

// The recognition window may have no cancel control. Only the empty, read-only
// wallet probe may refresh, never a pending upload, a selected batch or a claim.
export async function closeUploadDialog(page,{emptyProbe=false}={}) {
  if(!await currentLayer(page))return true
  const box=await layer(page,'.el-dialog,[role=dialog]',/文件上传识别/,800)
  if(await dismiss(page,box))return true
  if(!emptyProbe)return false
  const u=new URL(page.url())
  if(u.origin!=='https://wsbx.tsinghua.edu.cn'||u.pathname!=='/wsyy/fpgl')return false
  if(await page.locator('.el-drawer:visible,.el-table__body-wrapper .el-checkbox.is-checked,.el-table tbody input:checked').count())return false
  if(!await box.evaluate(e=>[...e.querySelectorAll('input[type=file]')].every(i=>!i.files.length)&&!/验真中|上传成功|\.(pdf|ofd|png|jpe?g)\b/i.test(e.innerText)))return false
  await page.reload({waitUntil:'domcontentloaded',timeout:30000})
  await page.locator(cssCandidates('wallet.table')[0]).filter({visible:true}).first().waitFor({timeout:20000})
  return !await currentLayer(page)
}

export async function uploadOne(page, file, { waitMs = 12000, invoiceNo = '' } = {}) {
  const name = file.split('/').pop();

  const toastCss = cssCandidates('toast')[0];
  let result = null;
  let lastText = '';

  // 打开上传弹窗（清了残留弹窗再点）
  if (await currentLayer(page)) throw Error('已有弹窗未关闭，未开始上传');
  const opener = await findLoc(page, 'upload.opener', { timeout: 8000 });
  if (!opener) throw new Error('找不到上传入口「点击开始」（页面可能改版，请运行 node probe.mjs 自检）');
  await opener.loc.click({ timeout: 8000 });
  await page.waitForTimeout(1200);

  const dialog = await layer(page,'.el-dialog,[role=dialog]',/文件上传识别/,8000)
  // 文件框通常是隐藏 input，按 attached 探测
  const fi = await findLoc(dialog, 'upload.fileInput', { timeout: 4000, state: 'attached' });
  if (!fi) throw new Error('上传弹窗内找不到文件选择框（页面可能改版，请运行 node probe.mjs 自检）');
  await fi.loc.setInputFiles(file);

  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(900);
    const dt = (await dialog.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    const toast = (await page.locator(toastCss).allInnerTexts().catch(() => []))
      .join(' ').replace(/\s+/g, ' ').trim();
    lastText = `${dt} ${toast}`;
    result = classifyVerdict(lastText, invoiceNo);
    if (result) break;
  }
  if (!result) {
    result = { verdict: 'timeout', reason: '等待验真超时', occupiedBy: '' };
    recordUnmatched('verdict', lastText);
  }

  if (result.verdict === 'accepted') {
    const confirm = await findLoc(dialog, 'upload.confirm', { timeout: 2000 });
    if(!confirm)throw Error('验真通过但未找到确定按钮，请核实票夹')
    await action(page,dialog,'确定')
  } else if(result.verdict!=='timeout' && !await closeUploadDialog(page)){
    throw Error('验真未通过且弹窗无法安全关闭：'+result.verdict+' '+(result.reason||''))
  }
  await page.waitForTimeout(500);
  return { file, name, ...result };
}
