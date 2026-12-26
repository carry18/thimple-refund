import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {classifyAudit,routeStatus,auditPreviewCached} from '../lib/readonly-audit.mjs';
assert.equal(routeStatus('待修改'),'draft');
assert.equal(routeStatus('流转待选项目'),'snapshot');
assert.equal(routeStatus('未知'),'unknown');
assert.equal(classifyAudit('draft'),'完整核验');
assert.equal(classifyAudit('snapshot',[],['附件']),'快照核验');
assert.equal(classifyAudit('snapshot',['支付不符']),'待人工核实');
assert.equal(classifyAudit('draft',[],['支付']),'待人工核实');
const d=mkdtempSync(join(tmpdir(),'ro-'));
try{
 let calls=0;
 const opt={file:join(d,'cache'),doc:'CL1',meta:{status:'流转待选项目',amount:'100.00'},text:'doc',config:{},inputs:[join(d,'file')],options:()=>({}),compare:()=>{
   calls++;return {level:'快照核验',issues:[],pending:['附件'],ok:false};
 }};
 const run=()=>auditPreviewCached(opt);
 assert.deepEqual(run().变化,['首次']);
 assert.equal(run().变化,'无');assert.equal(calls,1);
 opt.text='updated';assert.deepEqual(run().变化,['快照']);
 opt.meta.amount='20.00';assert.deepEqual(run().变化,['状态']);
 writeFileSync(opt.inputs[0],'new');assert.deepEqual(run().变化,['核验依据']);
 opt.config.names=['甲'];assert.deepEqual(run().变化,['核验依据']);
 assert.equal(calls,5);
}finally{rmSync(d,{recursive:true,force:true})}
console.log('只读分流、三级结论、快照及本地依据变化检测通过');
import {newestPreview} from '../lib/readonly-audit.mjs';
const card=t=>'操作时间：2026-01-01 10:01:'+t+'\n单据状态：流转待选项目';
assert.equal(newestPreview([card('01'),card('09')],'流转待选项目').i,1);
assert.throws(()=>newestPreview([card('09'),card('09')],'流转待选项目'));
assert.throws(()=>newestPreview([card('09')],'已完成'));
import {comparePreview} from '../lib/readonly-audit.mjs';
const example=`出差类型：公务出差
出差事由 项目调研 出差地点 某县
费用明细
100.00 100.00
交通信息
1 王一 甲→乙 √ - 100.00 100.00
住宿信息
补充说明
支付信息
1 网银对私（校内） 王一（2025000012） 0000 银行 100.00
以下为票据信息
1 ...012345678 王一 100.00 100.00
本报销单所有发票总金额：100.00`;
const options={type:'因公出差',purpose:'项目调研',names:['王一'],batch:[{发票号:'100012345678',金额:100}],subsidies:[],formTotal:100,payments:{对公:[],对私:[{姓名:'王一',学号:'2025****12',金额:100}]}};
const check=t=>comparePreview(t,{amount:'100.00'},options);
assert.equal(check(example).level,'快照核验');
assert.deepEqual(check(example.replace('项目调研','另一事由')).issues,['差旅事由与本地配置不一致']);
assert.equal(check(example.replace('100.00 100.00\n本报','300.00 100.00\n本报')).level,'待人工核实');
