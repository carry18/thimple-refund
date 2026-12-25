// Read-only. Never accept a match across the bank/account column boundary.
import {parseInvoicePdf} from './invoice-pdf.mjs';
import {assertDraft} from './claim-actions.mjs';

const clean = v => typeof v === 'string' ? v.normalize('NFKC').replace(/\s+/gu,'') : '';
const unique = (list,label) => {
  if (list.length !== 1) throw Error(label+'匹配 '+list.length+' 项，需人工核实');
  return list[0];
};

export function sellerFields(raw) {
  const text=clean(raw);
  const tag=unique([...text.matchAll(/(?:销售方|销方)开户(?:银行|行):/g)],'销方开户行标记');
  const section=text.slice(tag.index+tag[0].length);
  const match=section.match(/^([^;,:，；]{2,80})[;,](?:(?:销售方|销方))?银行账[号戶户]:([^;,]{1,70})(?:[;,]|$)/u);
  if(!match || /^(?:.*(?:购方|购买方))/.test(match[1]) ||
    /银行账[号户]/.test(section.slice(match[0].length).split(/(?:购方|购买方)开户/)[0]))
    throw Error('销方开户行及账号无法唯一分栏，需核对原件');
  return {bank:match[1],account:match[2]};
}

export const validAccount=s=>/^\d+(?:-\d+)*$/.test(s)&&s.replaceAll('-','').length>=6;
export const mask=s=>validAccount(s)?'尾号'+s.replaceAll('-','').slice(-4)+'（'+s.replaceAll('-','').length+'位）':'缺失、遮蔽或格式待核实';
export function compareBankFields(expected,actual) {
  const eb=clean(expected.bank), ab=clean(actual.bank);
  const ea=clean(expected.account), aa=clean(actual.account);
  const bank=(!eb||!ab||/[*…]|\.\.\./.test(eb+ab))?'待核实':eb===ab?'一致':'不一致';
  const account=(!validAccount(ea)||!validAccount(aa))?'待核实':
    ea===aa?'一致':ea.replaceAll('-','')===aa.replaceAll('-','')?'分隔符不同，待核实':'不一致';
  const prefix=ab.startsWith(eb)?ab.slice(eb.length):'';
  const shifted=!!eb && /^\d+-?$/.test(prefix) && ea.startsWith(prefix) &&
    validAccount(aa) && ea.slice(prefix.length)===aa;
  const safeBank=s=>s.replace(/\d{4,}/g,'***');
  return {ok:bank==='一致'&&account==='一致',
    开户行:{结果:bank,销方:safeBank(eb),系统:safeBank(ab)},
    银行账号:{结果:account,销方:mask(ea),系统:mask(aa)},
    提示:shifted?'账号前缀疑似落入开户行列，请独立复核两栏':null};
}

async function readTable(page,headers) {
  let table=page.locator('.el-table:visible');
  for(const h of headers)table=table.filter({hasText:h});
  if(await table.count()!==1)throw Error(headers[0]+'表不存在或不唯一');
  return table.evaluate((el,keys)=>{
    const headers=Array.from(el.querySelectorAll(':scope > .el-table__header-wrapper th'),e=>e.textContent.trim());
    const indices=keys.map(h=>headers.indexOf(h));
    if(keys.some((h,i)=>indices[i]<0||headers.lastIndexOf(h)!==indices[i]))throw Error('表头缺失或重复');
    return Array.from(el.querySelectorAll(':scope > .el-table__body-wrapper tbody tr'),tr=>indices.map(i=>{
      const cell=tr.cells[i];
      if(!cell)throw Error('缺少列');
      const fields=cell.querySelectorAll('input:not([type=hidden]),textarea');
      if(fields.length>1)throw Error('列内有多个值');
      return (fields.length?fields[0].value:cell.innerText).trim();
    }));
  },headers);
}

export function matchCorporateRow(rows,issuer) {
  if(!clean(issuer))throw Error('缺少开票单位');
  return unique(rows.filter(([n])=>clean(n)===clean(issuer)),'对公收款单位');
}

export function extractSellerBankInfo(invoiceFile) {
  const pdf=parseInvoicePdf(invoiceFile);
  if(!pdf.seller||!pdf.invoiceNo||[...clean(pdf.raw).matchAll(/发票号码:/g)].length!==1)
    throw Error('需要可唯一定位销方和票号的单张发票');
  return {company:pdf.seller,invoiceNo:pdf.invoiceNo,...sellerFields(pdf.raw)};
}

export async function verifiedSeller(page,docNo,invoiceFile) {
  const expected=extractSellerBankInfo(invoiceFile);
  await assertDraft(page,docNo);
  const tickets=await readTable(page,['票据代码号码','开票单位','报销事项']);
  const [,issuer]=unique(tickets.filter(([no])=>clean(no)===expected.invoiceNo),'原单票号');
  if(clean(issuer)!==clean(expected.company))throw Error('发票销方与原单开票单位不同');
  return expected;
}

// 仅放行明确列出的银行简称，分支机构后缀必须完整一致。
export function bankEquivalence(expected,actual) {
  const canonical=s=>clean(s).replace(/^上海浦东发展银行(?:股份有限公司)?/,'浦发银行');
  const bank=canonical(expected.bank), other=canonical(actual.bank);
  const a=clean(expected.account), b=clean(actual.account);
  const bankOK=!!bank && !/[*…]|\.\.\.|\d{4,}/.test(bank) && bank===other;
  const accountOK=validAccount(a)&&validAccount(b)&&a.replaceAll('-','')===b.replaceAll('-','');
  return {bankOK,accountOK,equivalent:bankOK&&accountOK};
}

export async function auditCorporateBank(page,docNo,invoiceFile) {
  const expected=await verifiedSeller(page,docNo,invoiceFile);
  const issuer=expected.company;
  const rows=await readTable(page,['收款单位名称','开户行','银行账号']);
  const [company,bank,account]=matchCorporateRow(rows,issuer);
  await assertDraft(page,docNo);
  return {单号:docNo,收款单位:company,票号尾六位:expected.invoiceNo.slice(-6),...compareBankFields(expected,{bank,account}),...bankEquivalence(expected,{bank,account})};
}
