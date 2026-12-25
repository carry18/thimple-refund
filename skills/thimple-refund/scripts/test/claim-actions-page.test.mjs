import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import * as api from '../lib/claim-actions.mjs';
const b=await chromium.launch({channel:'chrome'});
try{
 const p=await b.newPage();
 const table=(heads,cells)=>`<div class="el-table"><div class="el-table__header-wrapper"><table><tr>${heads.map(x=>'<th>'+x+'</th>').join('')}</tr></table></div><div class="el-table__body-wrapper"><table><tbody><tr>${cells.map(x=>'<td>'+x+'</td>').join('')}</tr></tbody></table></div></div>`;
 await p.setContent('单据号： CL123'+table(['人员','闭环否'],['王一 (2025****12)','<button title="修改行程详情与特殊情况说明" onclick="document.querySelector(\'.el-drawer\').hidden=false">查看</button>'])+
 '<div class="el-drawer" hidden>行程详情 当前人员：王一 <button class="el-drawer__close-btn" onclick="this.parentNode.hidden=true">关闭</button>'+table(['序','日期','行程','交通工具','报销金额','电子发票'],['1','2026-12-21','北京→西昌','飞机','780','123'])+'当前行程完整</div>'+
 table(['收款单位名称','金额'],['测试单位','<input value="1,100.00">'])+table(['收款人','金额'],['王一','200'])+
 table(['附件名称','附件来源'],['其他_原件.xlsx','报销单']));
 const r=await api.readItineraries(p,'CL123',['王一']);
 assert.equal(r[0].legs[0].交通工具,'飞机');
 assert.equal((await api.readPayments(p,'CL123')).total,1300);
 await assert.rejects(api.assertDraft(p,'CL124'),/原单号/);
 await assert.rejects(api.replaceClaimAttachment(p,{docNo:'CL123',oldFile:'原件.xlsx',newFile:'新件.xlsx'},{uploadClaimAttachments:async()=>{},saveAndReload:async()=>{}}),/保留旧件/);
 assert.deepEqual(await api.readAttachments(p,'CL123'),[['其他_原件.xlsx','报销单']]);
 console.log('模拟原单、行程、遮罩、支付及附件测试通过');
}finally{await b.close()}
