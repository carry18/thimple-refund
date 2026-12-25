import {actionBuffer} from './ui-wait.mjs';
// 在已登录的页面上上传一张票据，等验真终态并返回判定
// 定位与判定原文全部走 selectors.json；未知原文记入 输出/unmatched-patterns.jsonl，不猜测归类
import { findLoc, cssCandidates, recordUnmatched } from './sel.mjs';
import { classifyVerdict } from './verdict.mjs';

/** 关掉「文件上传识别」弹窗：本站 Escape 无效 → 点「取消」，再兜底旧 dialogClose */
export async function closeUploadDialog(page) {
  const dialogCss = cssCandidates('upload.dialog')[0];
  for (let k = 0; k < 3; k++) {
    if (!(await page.locator(dialogCss).count())) return true;
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(350);
    if (!(await page.locator(dialogCss).count())) return true;
    for (const id of ['upload.cancel', 'upload.dialogClose']) {
      const hit = await findLoc(page, id, { timeout: 600 });
      if (hit) { await hit.loc.click({ force: true }).catch(() => {}); await page.waitForTimeout(400); break; }
    }
  }
  return (await page.locator(dialogCss).count()) === 0;
}

export async function uploadOne(page, file, { waitMs = 12000, invoiceNo = '' } = {}) {
  const name = file.split('/').pop();
  const dialogCss = cssCandidates('upload.dialog')[0];
  const toastCss = cssCandidates('toast')[0];
  let result = null;
  let lastText = '';

  // 打开上传弹窗（清了残留弹窗再点）
  if (await page.locator(dialogCss).count()) await closeUploadDialog(page);
  const opener = await findLoc(page, 'upload.opener', { timeout: 8000 });
  if (!opener) throw new Error('找不到上传入口「点击开始」（页面可能改版，请运行 node probe.mjs 自检）');
  await opener.loc.click({ timeout: 8000 });
  await actionBuffer(page,1200);

  const dialogHit = await findLoc(page, 'upload.dialog', { timeout: 8000 });
  if (!dialogHit) throw new Error('上传弹窗未出现（页面可能改版，请运行 node probe.mjs 自检）');
  const dialog = dialogHit.loc;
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
    if (confirm) await confirm.loc.click({ force: true }).catch(() => {});
    else recordUnmatched('upload.confirm', lastText);   // 找不到确定按钮：不盲点，记录后走 Escape 关窗
  }
  await closeUploadDialog(page);
  await actionBuffer(page,500);
  return { file, name, ...result };
}
