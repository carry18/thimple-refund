import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtempSync,unlinkSync,rmdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as claim from '../lib/claim.mjs';
const dir=mkdtempSync(join(tmpdir(),'payee-fixture-'));
const invoiceFile=join(dir,'sample.pdf'),opts={docNo:'CL123',invoiceFile};
const browser=await chromium.launch({channel:'chrome'});
try{
 const p=await browser.newPage();
 await p.setContent('<meta charset="utf-8"><p>电子发票 发票号码:12345678901234567890</p><p>名称:清华大学 名称:测试公司</p><p>销方开户银行:浦发银行甲支行;银行账号:001234-5678901234;</p>');
 await p.pdf({path:invoiceFile});
 const expected=claim.extractSellerBankInfo(invoiceFile);
 assert.equal(expected.company,'测试公司');
 const table=(headers,html)=>`<div class="el-table"><div class="el-table__header-wrapper"><table><tr>${headers.map(x=>'<th>'+x+'</th>').join('')}</tr></table></div><div class="el-table__body-wrapper"><table><tbody>${html}</tbody></table></div></div>`;
 const labels=['单位名称','银行名称','银行账号'].map((k,i)=>`<div class="fq-area"><span class="fq-label">${k}</span><input id="f${i}"></div>`).join('');
 const html='单据号： CL123 差旅基础信息 票据信息 报销金额： 12.00'+
 table(['票据代码号码','开票单位','报销事项'],'<tr><td>12345678901234567890</td><td>测试公司</td><td>交通费</td></tr>')+
 table(['支付方式','收款单位名称','开户行','银行账号'],'<tr><td>对公</td><td><span id="unit">请选择收款单位名称</span><button class="fq-search" onclick="picker.hidden=false"></button></td><td id="bank"></td><td id="acct"></td></tr>')+
 `<button onclick="localStorage.chosen=JSON.stringify([unit.innerText,bank.innerText,acct.innerText])">暂存</button>
 <div class="el-dialog" id="picker" hidden>选择往来单位
 <label><input type="checkbox">仅显示本人收藏的往来单位</label>
 <input placeholder="输入单位名称回车" onkeydown="if(event.key==='Enter')draw()">
 <button onclick="editor.hidden=false">添加往来单位</button>
 ${table(['','单位名称','银行名称','银行账号','省、市、自治区'],'')}
 <span class="el-pagination" id="total">共 0 条</span>
 <button onclick="picker.hidden=true">关闭</button>
 <button onclick="pick()">确定</button></div>
 <div class="el-dialog" hidden id="editor"><span class="el-dialog__title">添加往来单位</span>${labels}
 <button onclick="editor.hidden=true">关闭</button><button onclick="createPayee()">保存</button></div>
 <script>
 let data=[],saves=0;
 function draw(){
   const body=picker.querySelector('.el-table__body-wrapper tbody');
   body.innerHTML=data.map(x=>'<tr><td><input type="checkbox"></td><td onclick="this.parentNode.querySelector(\\'input\\').checked=true">'+x[0]+'</td><td>'+x[1]+'</td><td>'+x[2]+'</td><td>上海</td></tr>').join('');
   total.innerText='共 '+data.length+' 条'
 }
 function createPayee(){saves++;data.push([f0.value,f1.value,f2.value]);editor.hidden=true}
 function pick(){const cells=picker.querySelector('input:checked').closest('tr').cells;unit.innerText=cells[1].innerText;bank.innerText=cells[2].innerText;acct.innerText=cells[3].innerText;picker.hidden=true}
 if(localStorage.chosen)[unit.innerText,bank.innerText,acct.innerText]=JSON.parse(localStorage.chosen)
 </script>`;
 await p.route('**/*',r=>r.fulfill({body:html,contentType:'text/html; charset=utf-8'}));
 await p.goto('https://fixture.invalid/');
 const stage=()=>claim.prepareCorporatePayee(p,opts);
 const confirm=reply=>claim.confirmCorporatePayee(p,reply);
 const count=()=>p.evaluate(()=>saves);
 // 上游重复追加了两遍相同结果，首次查询永久 4 行/共 2 条，第二次恢复正常。
 await p.evaluate(()=>{
   data=[['测试公司','浦发银行甲支行','0012345678901234'],['测试公司','浦发银行甲支行001234-','5678901234']];
   window.originalDraw=draw;window.lookups=0;
   draw=()=>{originalDraw();if(++window.lookups===1){
     const body=picker.querySelector('.el-table__body-wrapper tbody');
     body.innerHTML+=body.innerHTML;
   }};
 });
 const recovered=await claim.searchCorporatePayees(p,opts);
 assert.equal(recovered.attempts,2);
 assert.equal(recovered.status,'unique');
 assert.equal(recovered.candidates.length,2);
 assert.equal(await count(),0);
 await p.evaluate(()=>{data=[];draw=window.originalDraw});
 let r=await stage();
 assert.equal(await claim.cancelCorporatePayee(p),true);
 await assert.rejects(confirm(r.确认口令));
 assert.equal(await count(),0);
 await p.evaluate(()=>data=[['测试公司','浦发银行甲支行','****1234']]);
 assert.equal((await stage()).status,'unverified');
 await p.evaluate(()=>data=[]);
 r=await stage();
 assert.equal(r.status,'awaiting_confirmation');
 assert.ok(!JSON.stringify(r).includes('001234'));
 await assert.rejects(confirm(true));await assert.rejects(confirm('确认新增'));
 assert.equal(await count(),0);
 await p.locator('#f2').fill('009999999999');
 await assert.rejects(confirm(r.确认口令),/变化/);
 assert.equal(await count(),0);
 r=await stage();
 await p.evaluate(()=>data.push(['测试公司','浦发银行甲支行','0012345678901234']));
 assert.equal((await confirm(r.确认口令)).status,'candidates_changed');
 assert.equal(await count(),0);
 await p.evaluate(()=>data=[]);
 r=await claim.resolveCorporatePayee(p,{...opts,prepare:true,apply:true});
 assert.equal(await count(),0);
 assert.equal((await confirm(r.确认口令)).status,'created_verified');
 await assert.rejects(confirm(r.确认口令));assert.equal(await count(),1);
 assert.equal(await p.evaluate(()=>localStorage.chosen),undefined);
 assert.equal((await claim.resolveCorporatePayee(p,opts)).status,'unique');
 await p.evaluate(()=>data.push(['测试公司','上海浦东发展银行甲支行','0012345678901234']));
 assert.equal((await claim.resolveCorporatePayee(p,{...opts,apply:true})).status,'multiple');
 assert.equal(await p.evaluate(()=>localStorage.chosen),undefined);
 await p.evaluate(()=>data.pop());
 await assert.rejects(claim.resolveCorporatePayee(p,{...opts,choice:1,apply:true}),/重选/);
 const done=await claim.resolveCorporatePayee(p,{...opts,apply:true});
 assert.equal(done.status,'verified');assert.equal(done.audit.equivalent,true);
 console.log('模拟新增、确认、表单变化、并发建档、重复确认与暂存回读通过');
}finally{
 await browser.close();
 if(existsSync(invoiceFile))unlinkSync(invoiceFile);
 rmdirSync(dir);
}
