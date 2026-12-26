import {finalChecks} from './final-check.mjs';

function cents(value){
  const s=String(value??'').trim();
  if(!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s))return null;
  const n=Math.round(Number(s.replaceAll(',',''))*100);
  return Number.isSafeInteger(n)?n:null;
}
export function compareAmounts(state,lines,form){
  const issues=[], total=cents(state.amount), sheet=cents(form), diff=cents(state.diff);
  let publicPay=0,privatePay=0;
  for(const row of lines){
    const n=cents(row.金额);
    if(n===null||n<0||!row.收款方||!['对公','对私'].includes(row.方式)){issues.push('支付行待核实');continue;}
    if(row.方式==='对公')publicPay+=n;else privatePay+=n;
  }
  if(total===null||total<=0)issues.push('报销金额未核实');
  if(sheet===null||total!==sheet)issues.push('表格合计缺失或不符');
  if(total!==publicPay+privatePay)issues.push('支付合计不符');
  if(diff!==0)issues.push('系统差额非零或未读取');
  return {金额一致:!issues.length,报销:state.amount,表格:form,对公:publicPay/100,对私:privatePay/100,支付:(publicPay+privatePay)/100,差额:state.diff,异常:issues};
}
export function uploadSummary(...args){return uploadCheck(...args).text}
export function uploadCheck(pre,report,retries,gate){
  const rows=finalChecks(report,retries), valid=pre.filter(x=>x.verdict==='upload');
  const issues=[];
  if(!gate?.canUpload)issues.push('预检未通过');
  if(!valid.length)issues.push('无有效票据');
  let passed=0,sum=0;
  const byNo=new Map();
  for(const r of rows){
    if(!byNo.has(r.no))byNo.set(r.no,[]);
    byNo.get(r.no).push(r);
  }
  for(const v of valid){
    const hits=byNo.get(v.invoiceNo)||[], r=hits[0];
    const amount=cents(v.amount);
    if(amount!==null)sum+=amount;
    const reason=!v.invoiceNo||hits.length!==1?'票号缺失或重复':r.upload&&r.upload.verdict!=='accepted'?r.upload.verdict||'上传未知':!r.result?'未核对':!r.result.ok?'核对异常':amount===null?'金额未知':null;
    if(reason)issues.push(String(v.invoiceNo||'?').slice(-6)+' '+reason);else passed++;
  }
  if(new Set(valid.map(v=>v.invoiceNo)).size!==valid.length||rows.length!==valid.length)issues.push('批次数量或唯一性异常');
  const mats=report.filter(r=>r.阶段==='投送'),sent=mats.filter(r=>r.ok).length;
  if(sent<mats.length)issues.push('附件投送异常');
  const money=valid.every(v=>cents(v.amount)!==null)?(sum/100).toFixed(2):'待核实';
  return {ok:!issues.length,text:[`本批预检可传 ${valid.length} 张，票面 ${money} 元，终核 ${passed}/${valid.length}，附件投送记录 ${sent}/${mats.length}`,
    issues.length?'异常 '+issues.length+' 项｜'+issues.slice(0,8).join('、')+'。查本地核对名单及日志':'下一步核实附件完整性及原单状态'].join('\n')};
}
