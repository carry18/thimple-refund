import {inspectDraft} from '../lib/draft-audit.mjs';
import assert from 'node:assert/strict';
const names=['甲','乙'],dates='2026-01-01/2026-01-02';
const d={amount:'300',diff:'0',fields:['公务出差','调研',dates,'某市','甲、乙\n请确认出差人是否完整'],
 trips:names.map(人员=>({人员,日期:dates,路线:'甲地至乙地',人员类型:'学生',闭环否:'是'})),
 tickets:names.map((_,i)=>({票据代码号码:String(i),票据金额:100+i*100,报销金额:100+i*100,报销事项:'住宿费'})),
 stays:names.map((住宿人,i)=>({住宿人,票据代码号码:String(i),报销金额:100+i*100,住宿地点:'某县',住宿标准:'300',住宿天数:1,入离店时间:dates})),
 cases:[],sub:[],files:[{附件名称:'表.xlsx'}],lines:names.map((收款方,i)=>({收款方,方式:'对私',金额:100+i*100}))};
const o={names,batch:d.tickets.map(r=>({发票号:r.票据代码号码,金额:r.票据金额})),formTotal:300,subsidies:[],files:['表.xlsx'],payments:{对私:d.lines.map(r=>({姓名:r.收款方,金额:r.金额}))}};
const first=inspectDraft(d,o);
assert.deepEqual([...first.issues,...first.pending],[]);
for(const mutate of [
 x=>x.trips.pop(),x=>x.trips[0].闭环否='否',x=>x.fields[1]='',x=>x.stays[0].住宿地点='',
 x=>x.stays[0].住宿天数=2,x=>x.tickets[1].票据代码号码='0',x=>x.files.pop(),
 x=>{x.lines[0].金额=200;x.lines[1].金额=100},x=>x.diff=1,x=>x.sub.push(['','甲','','',100,'',80]),
 x=>x.casesOpen=true,x=>x.tickets[0].报销金额=10]){
 const copy=structuredClone(d);mutate(copy);assert.ok(inspectDraft(copy,o).issues.length, String(mutate));
}
assert.ok(inspectDraft(d,{...o,batch:null}).pending.length);
assert.ok(inspectDraft({...d,fields:['公务出差','改变',dates,'某市','甲、乙']},{...o,before:first.fingerprint}).issues.length);
console.log('整单检查正常样例与14项异常、待核回归通过');
