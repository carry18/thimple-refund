import {actionBuffer} from './ui-wait.mjs';
import * as actions from './claim-actions.mjs';
export * from './claim-actions.mjs';
export function replaceClaimAttachment(page, options) {
  return actions.replaceClaimAttachment(page,options,{uploadClaimAttachments,saveAndReload});
}
// claim.mjs —— 境内差旅报销单的「固定动作」函数库
// 约定：传入已登录的 Playwright Page；不登录、不关浏览器、**不点提交/流转**。
// Agent 负责：先问、判断、对齐（全量名单/支付计划）、对不上时停下来问；函数负责可重复的操作。
// 用法：import { openClaim, readClaimState, setTravelPurpose, clearSubsidy, addTraveler,
//              setItineraryReason, clickGetSchoolTravelers, setPaymentAmounts, uploadClaimAttachments,
//              saveAndReload } from './lib/claim.mjs';

export async function waitClaimLoaded(page, timeout = 60000) {
  await page.waitForFunction(() => {
    const t = document.body.innerText;
    return t.includes('差旅基础信息') && t.includes('票据信息') && !t.includes('报销金额： 0.00');
  }, { timeout });
  await actionBuffer(page,500,{timeout:30000});
}

/** 「单据管理」→ 找业务编号那行 → 点「修改」→ 等加载。docNo 不传则点最后一行的修改（旧的便利入口，不推荐）。 */
export async function openClaim(page, docNo, {inManagement=false}={}) {
  if(!inManagement)await page.getByText('单据管理', { exact: true }).first().click();
  await actionBuffer(page,1500,{timeout:30000});
  if (docNo) {
    const rs = page.locator('tr').filter({ hasText: docNo });
    if (await rs.count() === 0) throw Error('单据管理里找不到业务编号 ' + docNo);
    let clicked = false;
    for (let i = 0; i < await rs.count() && !clicked; i++) {
      const mods = rs.nth(i).getByText('修改', { exact: true });
      for (let j = 0; j < await mods.count(); j++) if (await mods.nth(j).isVisible()) { await mods.nth(j).click(); clicked = true; break; }
    }
    if (!clicked) throw Error('看到业务编号行但「修改」不可见（含隐藏克隆行）：' + docNo);
  } else {
    await page.getByText('修改', { exact: true }).last().click();
  }
  await actionBuffer(page,2000,{timeout:30000});
  await waitClaimLoaded(page);
}

/** 读当前报销单状态（只读） */
export async function readClaimState(page) {
  const t = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  const g = (re) => (t.match(re) || [])[1] || null;
  const info = await page.evaluate(() => {
    const out = { tables: {} };
    const ths = (r) => [...r.querySelectorAll(':scope>.el-table__header-wrapper th')].map(x => x.innerText.trim()).filter(Boolean);
    for (const r of document.querySelectorAll('.el-table')) {
      const th = ths(r);
      if (!th.length) continue;
      const n = r.querySelectorAll(':scope>.el-table__body-wrapper tbody tr').length;
      if (th.includes('票据代码号码') && th.includes('报销事项')) out.tables.tickets = n;   // 同时有这两列才是票据信息表（住宿表只有票号列，汇总表只有报销事项列）
      if (th.includes('闭环否')) out.tables.itinerary = n;
      if (th.includes('住宿天数')) out.tables.hotel = n;
      if (th.includes('伙食补助')) out.tables.subsidy = n;
      if (th.includes('情况类型')) out.tables.case = n;
      if (th.includes('附件名称')) out.tables.attachment = n;
      if (th.includes('收款人')) out.tables.payment = n;
    }
    const r = [...document.querySelectorAll('.el-table')].find(x => [...x.querySelectorAll(':scope>.el-table__header-wrapper th')].some(h => h.innerText.trim() === '收款人'));
    if (r) {
      const th = [...r.querySelectorAll(':scope>.el-table__header-wrapper th')].map(x => x.innerText.trim());
      const ai = th.indexOf('金额');
      out.paymentRows = [...r.querySelectorAll(':scope>.el-table__body-wrapper tbody tr')].map(tr => {
        const who = [...tr.querySelectorAll('input')].map(i => i.value).find(v => /\d{4}\*{4}\d{2}/.test(v)) || '';
        return [who.split('（')[0], String([...tr.querySelectorAll('td')][ai]?.querySelector('input')?.value || '').replace(/,/g, '')];
      });
    }
    return out;
  });
  const sum = (info.paymentRows || []).reduce((s, x) => s + Number(x[1] || 0), 0);
  return { url: page.url(), amount: g(/报销金额：\s*([\d,.]+)/), diff: g(/支付差额：\s*([\d,.]+)/), sum, ...info };
}

/** 暂存 → 刷新 → 等加载（改完必做，回读才算数） */
export async function saveAndReload(page) {
  await ensureClaimReady(page);
  await page.getByText('暂存', { exact: true }).first().click({ timeout: 8000 });
  await actionBuffer(page,2500,{timeout:30000});
  await page.reload({ waitUntil: 'domcontentloaded' });
  await actionBuffer(page,3000,{timeout:30000});
  await waitClaimLoaded(page).catch(() => {});
}

/** 差旅事由 = 参加的实践名称 */
export async function setTravelPurpose(page, text) {
  const lab = page.locator('.fq-label').filter({ hasText: '差旅事由' }).first();
  const area = lab.locator('xpath=ancestor::*[contains(@class,"fq-area")][1]');
  const inp = area.locator('input,textarea').first();
  await inp.click({ timeout: 8000 });
  await inp.fill(text);
  await actionBuffer(page,300,{timeout:30000});
  return inp.inputValue();
}

/** 删补助：一条条删 → 暂存 → 刷新回读，直到 0 条（快速连删会丢保存） */
export async function clearSubsidy(page, max = 12) {
  let deleted = 0;
  for (let k = 0; k < max; k++) {
    const dels = page.locator('button[title="删除补助信息"]');
    if (await dels.count() === 0) break;
    await ensureClaimReady(page);
    await dels.first().click({timeout:4000});
    await actionBuffer(page,1000,{timeout:30000});
    await saveAndReload(page);
    deleted++;
  }
  if (await page.locator('button[title="删除补助信息"]').count() !== 0) throw Error('补助未清完');
  return deleted;
}

import {reconcile, pickTraveler, searchTraveler, ensureClaimReady} from './traveler-reconcile.mjs';

export {searchTraveler, ensureClaimReady};

export async function addTraveler(page, person) {
  const result = await pickTraveler(page, person);
  if (result !== true) throw Error(person.name+' '+result);
  return true;
}

export async function reconcileTravelers(page, {docNo, roster}) {
  if (!/^CL[0-9]+$/.test(docNo)) throw Error('缺少原单号');
  async function read() {
    await page.getByText('添加人员',{exact:true}).first().waitFor({timeout:10000});
    const body = await page.locator('body').innerText();
    const match = body.match(/差旅基础信息[\s\S]*?出差人\s*([^]*?)(?:请确认出差人|添加人员)/);
    if (!body.includes(docNo) || !match) throw Error('单号或出差人字段无法核实');
    return match[1].trim().split(/[、，,\n]/).map(n=>n.trim()).filter(Boolean);
  }
  return reconcile(roster, {
    read,
    add: person => pickTraveler(page, person),
    save: async () => {
      await page.getByText('暂存',{exact:true}).first().click({timeout:8000});
      await actionBuffer(page,2500,{timeout:30000});
      await page.reload({waitUntil:'domcontentloaded'});
      await actionBuffer(page,3000,{timeout:30000});
    }
  });
}

/** 行程信息里该人行「行程&说明」→ 填第 textarea（默认第1个=行程不闭合）→ 确定 */
export async function setItineraryReason(page, name, text, textareaIndex = 0) {
  const dr = await actions.openItinerary(page,name);
  const tas = dr.locator('textarea:visible');
  await tas.nth(textareaIndex).fill(text);
  await actionBuffer(page,300,{timeout:30000});
  await dr.locator('button:visible').filter({ hasText: '确定' }).last().click({ timeout: 8000 });
  await dr.waitFor({state:'hidden',timeout:4000});
  await ensureClaimReady(page);
  return true;
}

/** 支付信息区点「获取校内出差人」（给当前出差人名单生成支付行） */
export async function clickGetSchoolTravelers(page) {
  await page.getByText('获取校内出差人', { exact: true }).first().click({ timeout: 8000 });
  await actionBuffer(page,2000,{timeout:30000});
}

/**
 * 按「支付计划」填 11 行金额：按 姓名+脱敏学号 精确匹配并断言；找不到/多命中/金额不符就 throw。
 * plan = [{姓名, 学号, 金额}] —— 不写回、不暂存（调用方 saveAndReload）
 */
export async function setPaymentAmounts(page, plan) {
  const rows = await page.evaluate(() => {
    const r = [...document.querySelectorAll('.el-table')].find(x => [...x.querySelectorAll(':scope>.el-table__header-wrapper th')].some(h => h.innerText.trim() === '收款人'));
    if (!r) return null;
    const th = [...r.querySelectorAll(':scope>.el-table__header-wrapper th')].map(x => x.innerText.trim());
    const ai = th.indexOf('金额');
    return [...r.querySelectorAll(':scope>.el-table__body-wrapper tbody tr')].map(tr => {
      const ins = [...tr.querySelectorAll('input')].map(i => i.value);
      const who = ins.find(v => /\d{4}\*{4}\d{2}/.test(v)) || '';
      return { who, amt: [...tr.querySelectorAll('td')][ai]?.querySelector('input')?.value || '' };
    });
  });
  if (!rows) throw Error('找不到支付信息表（收款人列）');
  if (rows.length !== plan.length) throw Error(`支付行 ${rows.length} != 支付计划 ${plan.length}`);
  const lack = plan.filter(p => !rows.some(r => r.who.startsWith(p.姓名 + '（') && r.who.includes(String(p.学号).slice(0, 4) + '****' + String(p.学号).slice(-2))));
  if (lack.length) throw Error('支付计划对不上页面：' + lack.map(x => x.姓名).join('、'));
  const table = page.locator('.el-table').filter({ hasText: '收款人' }).first();
  const hth = await table.locator(':scope > .el-table__header-wrapper th').allInnerTexts();
  const ai = hth.findIndex(h => h.trim() === '金额');
  const trs = table.locator(':scope > .el-table__body-wrapper tbody tr');
  for (const p of plan) {
    const key = p.姓名 + '（' + String(p.学号).slice(0, 4) + '****' + String(p.学号).slice(-2) + '）';
    const idx = rows.findIndex(r => r.who === key);
    if (idx < 0 || rows.filter(r=>r.who===key).length!==1) throw Error('按 姓名+学号 找不到唯一行：' + p.姓名);
    const inp = trs.nth(idx).locator('td').nth(ai).locator('input').first();
    await inp.click({ timeout: 8000 });
    await inp.fill(String(p.金额));
    await actionBuffer(page,120,{timeout:30000});
    const got = Number((await inp.inputValue()).replace(/,/g, ''));
    if (got !== Number(p.金额)) throw Error(`${p.姓名} 金额填后回读 ${got} != ${p.金额}`);
  }
  return true;
}

/** 非合同附件「上传附件」→ 电脑上传附件 → 其他类型的 file input（第4个）→ 确定（调用方 saveAndReload） */
export async function uploadClaimAttachments(page, files) {
  await ensureClaimReady(page);
  await page.locator('body').evaluate(e => window.scrollTo(0, e.scrollHeight));
  await actionBuffer(page,500,{timeout:30000});
  await page.getByText('上传附件', { exact: true }).first().click({ timeout: 8000 });
  await actionBuffer(page,1000,{timeout:30000});
  const dlg = page.locator('.el-dialog:visible').filter({ hasText: '电脑上传附件' }).last();
  const zones = await dlg.evaluate(d => [...d.querySelectorAll('input[type=file]')].map((inp, i) => {
    const up = inp.closest('.el-upload'); return { i, zone: up ? (up.innerText || '').replace(/\s+/g, ' ').slice(0, 60) : '' };
  }));
  const zh = zones.filter(z => z.zone.includes('其他类型'));
  if (zh.length !== 1) throw Error('非合同附件「其他」上传区不唯一：' + JSON.stringify(zones));
  await dlg.locator('input[type=file]').nth(zh[0].i).setInputFiles(files);
  await actionBuffer(page,2500,{timeout:30000});
  const dt = await dlg.innerText();
  for (const f of files) if (!dt.includes(String(f).split('/').pop())) throw Error('上传列表没出现 ' + f);
  await dlg.locator('button:visible').filter({ hasText: '确' }).last().click({ timeout: 8000 });
  await actionBuffer(page,800,{timeout:30000});
  return true;
}

// ───────────────── 发票附件（发票明细及附件 抽屉）─────────────────
// 踩过的坑：上传区数量因票种不同（铁路票 3 区 vs 住宿票 4 区）；
// 「按 input 序号」猜错区（把方罗婕传成审批表）、弹窗不关、不查重 → 重复上传。
// 下面全部按「区名」匹配 + 唯一性断言 + 同图不重传 + 保存后回读。

/** 打开某张发票的「发票明细及附件」抽屉（已开同票则直接返回） */
export async function openInvoiceDrawer(page, invoiceNo) {
  let dr = page.locator('.el-drawer:visible').last();
  if (await dr.count() && (await dr.innerText()).includes(String(invoiceNo))) return dr;
  if (await dr.count()) {   // 别的票的抽屉还开着 → 先关
    const close = dr.locator('button:visible').filter({ hasText: '关闭' }).last();
    if (await close.count()) await close.click().catch(() => {});
    await actionBuffer(page,400,{timeout:30000});
  }
  const tbl = page.locator('.el-table').filter({ hasText: '票据代码号码' }).filter({ hasText: '报销事项' }).first();
  const rows = tbl.locator(':scope > .el-table__body-wrapper tbody tr');
  let hit = -1;
  for (let i = 0; i < await rows.count(); i++) if ((await rows.nth(i).innerText()).includes(String(invoiceNo))) { hit = i; break; }
  if (hit < 0) throw Error('票据信息里找不到发票号 ' + invoiceNo);
  await rows.nth(hit).locator('button').filter({ hasText: '附件' }).first().evaluate(b => b.click());
  await actionBuffer(page,800,{timeout:30000});
  dr = page.locator('.el-drawer:visible').last();
  if (!(await dr.innerText()).includes(String(invoiceNo))) throw Error('打开的附件抽屉不是 ' + invoiceNo);
  return dr;
}

/** 读某张发票抽屉里「附件信息」的附件名（input 值；drawer 的 innerText 看不带名字） */
export async function readInvoiceAttachmentNames(page, invoiceNo) {
  const dr = await openInvoiceDrawer(page, invoiceNo);
  return dr.evaluate((dr) => {
    const t = [...dr.querySelectorAll('.el-table')].find(x => [...x.querySelectorAll('.el-table__header-wrapper th')].some(h => h.innerText.trim() === '附件名称'));
    if (!t) return [];
    return [...t.querySelectorAll('.el-table__body-wrapper tbody tr')].map(tr => {
      const ins = [...tr.querySelectorAll('input')].map(i => i.value).filter(Boolean);
      return ins.length ? ins[0] : (tr.innerText || '').trim().split(/\s+/)[0];
    });
  });
}

/**
 * 给一张发票挂一份说明附件（幂等）。
 * - 已有同名附件 → 直接返回 {skipped:true}
 * - 上传区按文字「<category>类型」定位，必须恰好 1 个（不是按序号猜）
 * - 上传→确定→保存并关闭→重新打开读回该文件名必须恰好 1 条；否则 throw
 */
export async function attachInvoiceFile(page, invoiceNo, file, category = '其他') {
  const base = String(file).split('/').pop();
  let dr = await openInvoiceDrawer(page, invoiceNo);
  let names = await readInvoiceAttachmentNames(page, invoiceNo);
  if (names.some(n => n && (n === base || n.includes(base)))) return { skipped: true, reason: 'already attached' };

  await dr.getByText('拖拽上传', { exact: true }).first().click();
  await actionBuffer(page,800,{timeout:30000});
  const dlg = page.locator('.el-dialog:visible').filter({ hasText: '拖拽上传附件' }).last();
  await dlg.waitFor({ timeout: 5000 });
  const zones = await dlg.evaluate(d => [...d.querySelectorAll('input[type=file]')].map((inp, i) => {
    const up = inp.closest('.el-upload');
    return { i, zone: up ? (up.innerText || '').replace(/\s+/g, ' ').slice(0, 60) : '' };
  }));
  const hits = zones.filter(z => z.zone.includes(category + '类型'));
  if (hits.length !== 1) throw Error(`上传区「${category}」不唯一：${JSON.stringify(zones)}`);
  await dlg.locator('input[type=file]').nth(hits[0].i).setInputFiles([file]);
  await actionBuffer(page,1500,{timeout:30000});
  if (!(await dlg.innerText()).includes(base.slice(0, 20))) throw Error('上传列表中没出现：' + base);
  await dlg.locator('button:visible').filter({ hasText: '确定' }).last().click();
  await actionBuffer(page,500,{timeout:30000});
  await dr.locator('button:visible').filter({ hasText: '保存并关闭' }).last().click();
  await actionBuffer(page,1200,{timeout:30000});

  names = await readInvoiceAttachmentNames(page, invoiceNo);     // 重新读回验证
  const count = names.filter(n => n && (n === base || n.includes(base))).length;
  if (count !== 1) throw Error(`保存后回读 ${base} 条数=${count}（应为 1）`);
  const dr2 = page.locator('.el-drawer:visible').last();
  const close = dr2.locator('button:visible').filter({ hasText: '关闭' }).last();
  if (await close.count()) await close.click().catch(() => {});
  await actionBuffer(page,300,{timeout:30000});
  return { skipped: false, count };
}

export function removeSubsidy(page,docNo,name) {
  return actions.removeSubsidy(page,docNo,name,saveAndReload);
}

import {compareAmounts} from './brief.mjs';
export async function auditAmounts(page,docNo,formTotal) {
  const {lines}=await actions.readPayments(page,docNo);
  const state=await readClaimState(page);
  await actions.assertDraft(page,docNo);
  return compareAmounts(state,lines,formTotal);
}

export {auditCorporateBank} from './corporate-bank.mjs';

export {extractSellerBankInfo} from './corporate-bank.mjs';
export {searchCorporatePayees,matchCorporatePayee,prepareCorporatePayee,
  cancelCorporatePayee,confirmCorporatePayee} from './corporate-payee.mjs';
import {resolveWithSave} from './corporate-payee.mjs';
export function resolveCorporatePayee(page,opts) {
  return resolveWithSave(page,opts,saveAndReload);
}
export { auditLodging, fillLodging } from './lodging.mjs';

/** Explicit draft save only. Never retry a write or submit. */
export async function saveLodgingAndVerify(page,opts){
  const {auditLodging,fillLodging}=await import('./lodging.mjs');
  const before=await auditLodging(page,opts);
  if(before.every(r=>r.status==='ok')) return {saved:false,rows:before};
  const filled=await fillLodging(page,opts);
  if(!filled.every(r=>r.status==='ok')) throw Error('住宿地点核对失败');
  await saveAndReload(page);
  const rows=await auditLodging(page,opts);
  if(JSON.stringify(rows)!==JSON.stringify(filled)) throw Error('刷新后住宿信息不一致，请逐行核实');
  return {saved:true,rows};
}
export {auditDraft} from './draft-audit.mjs';

export {detectClaimStatus,readClaimPreview,comparePreview,compareAuditCheckpoint,classifyAudit,auditByStatus} from './readonly-audit.mjs';

import {replaceFormPair} from './transfer.mjs';
export {prepareTransfer,confirmTransfer,cancelTransfer,verifyTransfer} from './transfer.mjs';
export function replaceClaimForms(page,options){
  return replaceFormPair(page,options,{uploadClaimAttachments,saveAndReload});
}
