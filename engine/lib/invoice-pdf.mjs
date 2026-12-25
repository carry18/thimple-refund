// 从发票 PDF/OFD 文本里解析关键字段（铁路电子客票优先，其它票型尽力而为）
import { tool as execFileSync } from '../../bridge.mjs';
import { existsSync } from 'node:fs';
import { available, TOOLS, PLATFORM } from './tools.mjs';

const nfkc = (s) => (s || '').normalize('NFKC');

/** 清华大学的开票信息（报销说明要求：抬头+税号必须正确） */
/** 把酒店的营销房型名归一到标准类别：心怡大床房→大床房、高级双床房→双床房… */
export function normalizeRoomType(raw) {
  const v = String(raw || '');
  if (!v) return '';
  const rules = [
    [/大床|大床房|King/i, '大床房'],
    [/双床|双人|标间|标准间|Twin|Double/i, '双床房'],
    [/单人|单人间|Single/i, '单人房'],
    [/套房|套间|Suite/i, '套房'],
    [/亲子|家庭/i, '亲子房'],
    [/三人|Triple/i, '三人房'],
  ];
  for (const [re, name] of rules) if (re.test(v)) return name;
  return v;
}

export const TSINGHUA = {
  name: '清华大学',
  taxId: '12100000400000624D',
};

function textOf(file) {
  if (!existsSync(file)) return '';
  if (!available('pdftotext')) {
    throw new Error(`缺少 pdftotext（PDF 文本提取），无法解析发票。修复：${TOOLS.pdftotext.fix[PLATFORM]}`);
  }
  try {
    if (file.toLowerCase().endsWith('.pdf')) {
      // stderr 忽略：12306/微信导出的 PDF xref 表常损坏，poppler 会打印
      // "Invalid XRef entry" 但依然能还原文本，属噪声而非失败
      return execFileSync('pdftotext', ['-layout', file, '-'], {
        encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'],
      });
    }
  } catch { /* 忽略 */ }
  return '';
}

/** @returns {{invoiceNo?:string,date?:string,time?:string,from?:string,to?:string,train?:string,seat?:string,amount?:string,name?:string,idNo?:string,raw:string}} */
/** 校验发票抬头与纳税人识别号（报销说明硬要求） */
export function validateInvoiceHead(pdf) {
  const issues = [];
  if (!pdf.invoiceNo) issues.push('读不到发票号码');
  if (!pdf.buyerTaxId) {
    issues.push(`购买方纳税人识别号缺失或不是 ${TSINGHUA.taxId}`);
  }
  if (pdf.buyer && !pdf.buyer.includes(TSINGHUA.name)) {
    issues.push(`购买方名称是「${pdf.buyer}」，应为「${TSINGHUA.name}」`);
  }
  return { ok: issues.length === 0, issues };
}

export function parseInvoicePdf(file) {
  const raw = nfkc(textOf(file));
  const flat = raw.replace(/[ \t]+/g, ' ');
  const out = { raw };

  // 票种：铁路电子客票 / 普通发票（住宿、服务等）
  out.kind = /铁路电子客票/.test(flat) ? 'train' : /电子发票/.test(flat) ? 'invoice' : 'unknown';

  // 票面所有 18 位统一社会信用代码/纳税人识别号
  // 统一社会信用代码含字母；纯 18 位数字是发票号码/银行账号，排除
  out.taxIds = [...new Set((flat.match(/[0-9A-Z]{18}/g) || []).filter((x) => /[A-Z]/.test(x)))];
  out.buyerTaxId = out.taxIds.includes(TSINGHUA.taxId) ? TSINGHUA.taxId : null;

  if (out.kind === 'invoice') {
    out.invoiceNo = (flat.match(/发票号码[:：]\s*(\d{15,25})/) || [])[1];
    const d = flat.match(/开票日期[:：]\s*(\d{4})年(\d{1,2})月(\d{1,2})日/);
    if (d) out.issueDate = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`;
    // 价税合计（小写）
    out.total = (flat.match(/(?:（小写）|\(小写\))\s*[¥￥]?\s*([\d,]+\.\d{2})/) || [])[1]?.replace(/,/g, '');
    // 航空运输电子客票行程单：没有“小写”，合计行最后一列 CNY 是票面（票价+燃油+税+基金…）
    if (!out.total && /航空运输电子客票行程单/.test(flat)) {
      const p = flat.lastIndexOf('合计');
      const tail = flat.slice(p, p + 400);
      const nums = [...tail.matchAll(/CNY\s*([\d,]+\.\d{2})/g)].map(m => m[1].replace(/,/g, ''));
      if (nums.length) out.total = nums[nums.length - 1];
      out.airItinerary = true;
    }
    // 不含税合计
    const ex = flat.match(/合\s*计\s*[¥￥]?\s*([\d,]+\.\d{2})/);
    if (ex) out.amountExclTax = ex[1].replace(/,/g, '');
    // 购销双方
    const names = [...flat.matchAll(/名称[:：]\s*([^\s]{2,40})/g)].map((m) => m[1]);
    out.buyer = names.find((n) => n.includes(TSINGHUA.name)) || names[0];
    out.seller = names.filter((n) => n !== out.buyer).sort((a, b) => b.length - a.length)[0];
    out.sellerTaxId = out.taxIds.find((x) => x !== TSINGHUA.taxId) || null;
    if (out.airItinerary) { const b = flat.match(/([\u4e00-\u9fa5]{2,10})\s*\n\s*购买方名称[:：]/); if (b) out.buyer = b[1]; }
    // 项目
    out.item = (flat.match(/\*(?:生产生活服务|生活服务|现代服务)\*([\u4e00-\u9fa5]{2,8})/) || [])[1];
    // 规格型号列常写房型（"*生产生活服务*住宿费  心怡大床房  间  1"）
    out.roomType = (flat.match(/\*[^*]{2,20}\*[^\s]+\s+([^\s]{2,12})\s+间/) || [])[1] || '';
    out.roomTypeStd = normalizeRoomType(out.roomType);

    // 备注里的入离日期与订单姓名
    const stay = flat.match(/入离日期[:：]?\s*(\d{1,2}-\d{1,2})\s*至\s*(\d{1,2}-\d{1,2})/);
    if (stay) out.stay = `${stay[1]} 至 ${stay[2]}`;
    const guest = flat.match(/订单姓名[:：]\s*([\u4e00-\u9fa5]{2,4})/);
    if (guest) out.guest = guest[1];
    return out;
  }

  out.invoiceNo = (flat.match(/发票号码[:：]\s*(\d{15,25})/) || [])[1];
  const d = flat.match(/开票日期[:：]\s*(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (d) out.issueDate = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`;

  // 乘车日期（出发日期）与开票日期是两回事
  const ride = flat.match(/(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2})[:：](\d{2})开/);
  if (ride) {
    out.date = `${ride[1]}-${ride[2].padStart(2, '0')}-${ride[3].padStart(2, '0')}`;
    out.time = `${ride[4].padStart(2, '0')}:${ride[5]}`;
  }

  const stations = [...flat.matchAll(/([\u4e00-\u9fa5]{2,6})站/g)].map((m) => m[1] + '站');
  if (stations.length >= 2) { out.from = stations[0]; out.to = stations[1]; }

  out.train = (flat.match(/\b([GDCZTKY]\d{1,4})\b/) || [])[1];
  out.seat = (flat.match(/(商务座|特等座|优选一等|一等座|二等座|多功能座|高级软卧|一等卧|二等卧|动卧|软卧|硬卧|硬座|软座|无座)/) || [])[1];
  out.amount = (flat.match(/票价[:：]\s*[¥￥]?\s*([\d,]+\.\d{2})/) || [])[1]?.replace(/,/g, '');
  // 退票费票：只有“退票费:¥12.50”，没有“票价”
  if (!out.amount) out.amount = (flat.match(/退票费[:：]\s*[¥￥]?\s*([\d,]+\.\d{2})/) || [])[1]?.replace(/,/g, '');

  const idm = flat.match(/(\d{4,}\*{2,}[0-9X]{3,4})/);
  if (idm) out.idNo = idm[1];
  // 身份证后紧跟乘车人姓名
  const nm = flat.match(/\d{4,}\*{2,}[0-9X]{3,4}\s+([\u4e00-\u9fa5]{2,4})/);
  if (nm) out.name = nm[1];
  return out;
}
