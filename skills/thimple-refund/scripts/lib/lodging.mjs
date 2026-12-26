import { actionBuffer, stableRead, LookupPending } from './ui-wait.mjs';

const dialogs = '.el-dialog:visible,[role=dialog]:visible,.el-drawer:visible';
const key = r => JSON.stringify([r.invoice,r.name]);
const compact = s => s.replace(/\s/g,'');
const equivalent = (s,target) => {
  const parts=target.split('-');
  const normalize=x=>compact(x).replace(/[-/／]/g,'');
  return [parts.join(''),parts.slice(1).join('')].includes(normalize(s));
};
export function compareLodging(rows,plan){
  if(!plan?.length || plan.some(p=>!/^\d+$/.test(p.invoice)||!p.name||!/^.+-.+-.+$/.test(p.place)))
    throw Error('需要完整票号、住宿人和省-市州-区县');
  for(const list of [plan,rows]){
    if(new Set(list.map(key)).size!==list.length) throw Error('同票同人重复，需按日期人工拆分核实');
  }
  if(rows.length!==plan.length) throw Error('住宿行数与清单不一致');
  return plan.map(p=>{
    const row=rows.find(r=>key(r)===key(p));
    if(!row) throw Error('住宿人和票号不匹配');
    return {...row,status:!row.place?'missing':equivalent(row.place,p.place)?'ok':'conflict'};
  });
}
function table(page){
  return page.locator('.el-table:visible').filter({has:page.getByText('住宿地点',{exact:true})});
}
async function read(page,docNo){
  if(!/^CL\d+$/.test(docNo)||!(await page.locator('body').innerText()).match(new RegExp(docNo+'(?!\\d)')))
    throw Error('报销单号不匹配');
  if(await table(page).count()!==1) throw new LookupPending('未唯一定位住宿表');
  return table(page).evaluate(t=>{
    const headers=[...t.querySelectorAll('thead tr:first-child th')].map(h=>h.innerText.trim());
    const indices=['票据代码号码','住宿人','住宿地点','入离店时间','报销金额','住宿天数','住宿标准'].map(h=>headers.indexOf(h));
    if(indices.includes(-1)) throw Error('住宿表头变化');
    return [...t.querySelectorAll('.el-table__body-wrapper tbody > tr')].filter(r=>r.offsetWidth).map(r=>{
      const [invoice,name,place,dates,amount,nights,standard]=indices.map(i=>{
        const cell=r.cells[i];
        return [...cell.querySelectorAll('input')].map(x=>x.value).join('/')||cell.innerText.trim();
      });
      return {invoice,name,place,dates,amount,nights,standard};
    });
  });
}
export async function auditLodging(page,{docNo,plan}){
  const rows=await stableRead(page,()=>read(page,docNo),{timeout:9000});
  return compareLodging(rows,plan);
}
export async function fillLodging(page,opts){
  const before=await auditLodging(page,opts);
  const unchanged=rows=>rows.every((r,i)=>['invoice','name','dates','amount','nights'].every(k=>r[k]===before[i][k]));
  let rows=before;
  for(const p of opts.plan){
    if(rows.some(r=>r.status==='conflict')) throw Error('已有住宿地点冲突，停止填写');
    if(rows.find(r=>key(r)===key(p)).status==='ok') continue;
    const row=table(page).locator('.el-table__body-wrapper tbody > tr:visible')
      .filter({has:page.getByText(p.invoice,{exact:true})}).filter({has:page.getByText(p.name,{exact:true})});
    const index=await table(page).locator('thead tr:first-child th').evaluateAll(h=>h.findIndex(x=>x.innerText.trim()==='住宿地点'));
    const cell=row.locator('td').nth(index);
    if(index<0||await row.count()!==1||(await cell.innerText()).trim()) throw Error('住宿行已变化');
    const dialog=page.locator(dialogs).filter({hasText:'地区选择'});
    if(await dialog.count()) throw Error('地区弹窗未关闭');
    await cell.locator('.fq-search').click({timeout:4000});
    await actionBuffer(page);
    try{
      const input=dialog.locator('input:visible');
      await input.fill(p.place.split('-').at(-1),{timeout:4000});
      await actionBuffer(page);
      await input.press('Enter');
      await actionBuffer(page);
      const option=dialog.getByText(p.place,{exact:true});
      await stableRead(page,async()=>{
        if(await option.count()!==1||!await option.isVisible()) throw new LookupPending('地区未唯一匹配');
        return option.innerText();
      },{timeout:6500});
      await option.click({timeout:3000});
      await actionBuffer(page);
      await dialog.waitFor({state:'hidden',timeout:3000});
    }finally{
      if(await dialog.count()===1) await dialog.getByText('关闭',{exact:true}).click({timeout:2000});
    }
    const after=await auditLodging(page,opts);
    if(!unchanged(after)||after.some((r,i)=>key(r)===key(p)?r.status!=='ok':r.place!==rows[i].place))
      throw Error('住宿回读异常，停止后续写入');
    rows=after;
  }
  return rows;
}
