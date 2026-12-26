import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const root=mkdtempSync(join(tmpdir(),'route-test-'));
process.env.WSBX_STATE_DIR=root;
const api=await import('../lib/transfer.mjs');
const {parseTransferHistory,verifyNewTransfer,planFormReplacement,takeApproval}=api;
const o={docNo:'CL123',amount:100,bFile:join(root,'B.xlsx'),cFile:join(root,'C.xlsx'),oldFiles:['旧C.xlsx'],from:'乙',to:'甲',nextId:'2025****12'};
for(const f of [o.bFile,o.cFile])writeFileSync(f,'fixture');
const attachment=n=>['其他_'+n,'报销单'];
const proof=['凭证.jpg','发票夹'],old=attachment('旧C.xlsx'),b=attachment('B.xlsx'),c=attachment('C.xlsx');
assert.deepEqual(planFormReplacement([proof,old,b],o).missing,[o.cFile]);
assert.deepEqual(planFormReplacement([proof,old,b,c],o).keep,[proof,b,c]);
assert.throws(()=>planFormReplacement([proof,old,b,b],o));
assert.throws(()=>planFormReplacement([proof,['旧C.xlsx','发票夹']],o));
assert.throws(()=>planFormReplacement([proof,c],{...o,oldFiles:['C.xlsx']}));
const card=(a,b,t)=>a+'  '+b+'\n操作时间：2026-12-21 12:20:0'+t+'\n单据状态：流转待选项目';
const initial=card('甲','乙',1),sent=card('乙','甲',2);
const before=parseTransferHistory([initial]);
assert(verifyNewTransfer(before,parseTransferHistory([initial,sent]),'乙','甲'));
assert(!verifyNewTransfer(before,before,'乙','甲'));
assert(!verifyNewTransfer(before,parseTransferHistory([initial,card('乙','丙',2)]),'乙','甲'));
assert.throws(()=>parseTransferHistory([initial,initial]));
const key={},token={o,id:'once',expires:Date.now()+10000};
const approval={id:'once',decision:'confirm_transfer',docNo:o.docNo,to:o.to};
for(const v of [null,true,{...approval,id:'old'},{...approval,to:'丙'},{...approval,docNo:'CL12'}]){
 const map=new Map([[key,token]]);
 assert.throws(()=>takeApproval(map,key,v));assert(!map.has(key));
}
const map=new Map([[key,token]]);
assert.equal(takeApproval(map,key,approval),token);
assert.throws(()=>takeApproval(map,key,approval));
assert.throws(()=>takeApproval(new Map([[key,{...token,expires:0}]]),key,approval));

// No browser or network. Exercise both orchestrators with an in-memory page.
let rows=[proof,old],history=[initial],sends=0,changed=false,record=true;
let clock=Date.now();
const now=Date.now;
Date.now=()=>clock;
const page={
 waitForTimeout:async ms=>{clock+=ms},evaluate:async()=>[changed?'modified':'unchanged'],
 locator:q=>loc(q),getByText:t=>loc(t)
};
function loc(q){
 const has=t=>q.includes(t);
 return {q,filter:f=>loc(q+' '+(f.hasText||f.has?.q||'')),locator:s=>loc(q+' '+s),getByText:t=>loc(q+' '+t),
 first:()=>loc(q),waitFor:async()=>{},count:async()=>has('loading-mask')||has('.v-modal:visible')?0:1,
 innerText:async()=>q==='body'?'单据号：'+o.docNo+' 报销金额：100.00 支付差额：0.00':'无（不选项目，需要流转给下一人）',
 allInnerTexts:async()=>history,fill:async()=>{},press:async()=>{},inputValue:async()=>'甲（2025****12）',
 allTextContents:async()=>has('附件来源')?['附件名称','附件来源']:[has('收款单位名称')?'收款单位名称':'收款人','金额'],
 evaluateAll:async()=>has('fq-label')?true:has('附件来源')?structuredClone(rows):has('收款单位名称')?[]:[['甲','100']],
 click:async()=>{
  if(has('是否确定删除该附件')&&has('确定'))rows=rows.filter(r=>r!==old);
  if(has('fq-icon-submit')){sends++;if(record)history.unshift(sent)}
 }};
}
const ops={saveAndReload:async()=>{},uploadClaimAttachments:async()=>{rows.push(b,c)}};
try{
 await assert.rejects(api.replaceFormPair(page,o,{...ops,uploadClaimAttachments:async()=>{rows.push(b)}}));
 assert(rows.includes(old));rows=[proof,old];
 const r=await api.replaceFormPair(page,o,ops);
 assert.deepEqual(rows,[proof,b,c]);
 const prep=()=>api.prepareTransfer(page,{...o,receipt:r.receipt});
 const answer=v=>({...approval,id:v.id,docNo:o.docNo});
 const one=await prep();assert.equal(one.status,'awaiting_user_confirmation');assert.equal(sends,0);
 changed=true;await assert.rejects(api.confirmTransfer(page,answer(one)),/数据变化/);changed=false;
 const two=await prep();api.cancelTransfer(page);await assert.rejects(api.confirmTransfer(page,answer(two)));
 assert.equal(sends,0);
 const three=await prep();
 const done=await api.confirmTransfer(page,answer(three));
 assert.equal(done.status,'verified');assert.equal(sends,1);
 await assert.rejects(api.confirmTransfer(page,answer(three)));assert.equal(sends,1);
 o.docNo='CL456';history=[initial];record=false;
 await assert.rejects(prep(),/重新核验/);
 r.receipt=(await api.replaceFormPair(page,{...o,oldFiles:[],verifiedExisting:['B.xlsx','C.xlsx']},ops)).receipt;
 const four=await prep();
 assert.equal((await api.confirmTransfer(page,answer(four))).status,'unverified');
 assert.equal((await api.verifyTransfer(page,o.docNo)).status,'unverified');
 await assert.rejects(prep());assert.equal(sends,2);
 history.unshift(sent);
 assert.equal((await api.verifyTransfer(page,o.docNo)).status,'verified');assert.equal(sends,2);
 console.log('双表替换、用户确认、状态变化拦截、一次发送和延迟回读通过');
}finally{Date.now=now;rmSync(root,{recursive:true,force:true})}
