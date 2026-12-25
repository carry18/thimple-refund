// 验真结论分类：纯函数（不依赖 playwright），供 uploadOne 与离线测试复用
// 判定原文全部取自 selectors.json 的 verdict.* 条目；未知原文不猜测，返回 null 由调用方记录
import { patterns, anyTest } from './sel.mjs';

/** @returns {{verdict:string, reason:string, occupiedBy:string}|null} null 表示尚未到终态/未识别 */
export function classifyVerdict(text, invoiceNo = '') {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const mine = invoiceNo ? t.includes(invoiceNo) : true;
  if (anyTest('verdict.fail', t) && (mine || anyTest('verdict.parseMark', t))) {
    const occ = t.match(patterns('verdict.occupied')[0]);
    if (occ) return { verdict: 'occupied', reason: `被单据 ${occ[3]} 占用`, occupiedBy: occ[3] };
    if (anyTest('verdict.parseError', t)) return { verdict: 'parse-failed', reason: '文件解析失败', occupiedBy: '' };
    const m = t.match(patterns('verdict.rejectedReason')[0]) || t.match(patterns('verdict.rejectedDup')[0]);
    return { verdict: 'rejected', reason: (m?.[1] || m?.[0] || '').trim(), occupiedBy: '' };
  }
  if (anyTest('verdict.pass', t) && !anyTest('verdict.busy', t)) return { verdict: 'accepted', reason: '', occupiedBy: '' };
  return null;
}
