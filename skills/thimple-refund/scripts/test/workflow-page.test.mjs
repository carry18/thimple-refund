import {chromium} from 'playwright';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {execute} from '../lib/workflow.mjs';
import {makeSteps} from '../lib/workflow-steps.mjs';
const out=mkdtempSync(join(tmpdir(),'flow-page-'));
const browser=await chromium.launch({channel:'chrome'});
try{
  const page=await browser.newPage();
  const label=(name,body)=>'<div class="fq-area"><span class="fq-label">'+name+'</span>'+body+'</div>';
  const table=(heads,cells)=>'<div class="el-table"><div class="el-table__header-wrapper"><table><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead></table></div><div class="el-table__body-wrapper"><table><tbody>'+(cells?'<tr>'+cells.map(c=>'<td>'+c+'</td>').join('')+'</tr>':'')+'</tbody></table></div></div>';
  const html='单据号： CL123 差旅基础信息 票据信息 报销金额：100.00 支付差额：0.00'+
    label('差旅类型','<input value="公务出差">')+label('差旅事由','<input value="调研">')+
    label('出差日期','<input value="2026-12-21"><input value="2026-12-22">')+label('出差地点','某地')+label('出差人','王一')+
    table(['票据代码号码','开票内容','报销事项','票据金额','报销金额'],['12345678','车票','交通费',100,100])+
    table(['人员','人员类型','日期','路线','闭环否','说明否','操作'],['王一 (2025****12)','校内','2026-12-21','甲→乙','是','是','<button title="修改行程详情与特殊情况说明" onclick="document.querySelector(\'.el-drawer\').hidden=false">查看</button>'])+
    '<div class="el-drawer" hidden>行程详情 当前人员：王一 当前行程完整<button class="el-drawer__close-btn" onclick="this.parentNode.hidden=true">关闭</button>'+table(['日期','行程','交通工具','报销金额','电子发票'],['2026-12-21','甲→乙','火车',100,'12345678'])+'</div>'+
    table(['住宿天数'])+table(['伙食补助'])+table(['情况类型'])+
    table(['附件名称','附件来源'],['其他_表.xlsx','报销单']).replace('</tbody>','<tr><td>其他_决算.xlsx</td><td>报销单</td></tr></tbody>')+table(['收款单位名称','金额'])+
    table(['收款人','金额'],['王一（2025****12）',100])+
    '<button onclick="localStorage.saved=1+Number(localStorage.saved||0)">暂存</button><button onclick="localStorage.bad=1">提交</button>';
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  await page.goto('https://local.invalid/');
  const config={nextPerson:'王一',docNo:'CL123',names:['王一'],type:'因公出差',purpose:'调研',batch:[{发票号:'12345678',金额:100}],subsidies:[],
    payments:{对公:[],对私:[{姓名:'王一',学号:'2025****12',金额:100}]},
    settlement:{file:join(out,'决算.xlsx'),activity:'调研',department:'测试',sources:[{row:7,project:'示例',amount:100}],expenses:[{category:'国内差旅费',amount:100,calculation:'100×1'}]},
    form:{file:join(out,'表.xlsx'),rows:[['差旅','交通','调研',100,1,100,null,null,'王一','2025000012',null]]}};
  const run=()=>execute({out,apply:true,config,emit:()=>{}},makeSteps(async()=>({page,browser,onDraft:true})));
  const b=config.settlement;
  delete config.settlement;
  const stopped=await run();
  assert.equal(stopped.已完成.length,5);
  assert.match(stopped.下一步,/决算表/);
  assert.equal(await page.evaluate(()=>localStorage.saved),undefined);
  config.settlement=b;
  const first=await run();
  assert.equal(first.已完成.length,7,JSON.stringify(first));
  await run();
  assert.deepEqual(await page.evaluate(()=>[localStorage.saved,localStorage.bad]),['1',undefined]);
  console.log('模拟原单接续、实际浏览器暂存刷新、再次运行不重复写入通过');
}finally{await browser.close();rmSync(out,{recursive:true,force:true})}
