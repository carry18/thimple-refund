import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {workbook,missingAttachments,requiredFiles} from '../lib/workflow-steps.mjs';
const out=mkdtempSync(join(tmpdir(),'forms-'));
try{
 const b={file:join(out,'B.xlsx'),activity:'示例',department:'测试',sources:[{row:7,project:'示例',amount:80}],expenses:Array.from({length:8},()=>({category:'国内差旅费',amount:10,calculation:'10×1'}))};
 const c={file:join(out,'C.xlsx')};
 const x={config:{form:c,settlement:b,files:[]}};
 assert.equal(workbook(b,true,'B'),80);
 assert.equal(workbook(b,false,'B'),80);
 assert.throws(()=>workbook({...b,file:join(out,'bad.xlsx'),expenses:b.expenses.slice(1)},true,'B'));
 assert.throws(()=>workbook(b,false,'C'));
 assert.deepEqual(requiredFiles(x),['C.xlsx','B.xlsx']);
 assert.deepEqual(missingAttachments(x,[]),[c.file,b.file]);
 assert.deepEqual(missingAttachments(x,[['其他_C.xlsx']]),[b.file]);
 assert.deepEqual(missingAttachments(x,[['B.xlsx'],['其他_C.xlsx']]),[]);
 assert.throws(()=>missingAttachments(x,[['B.xlsx'],['其他_B.xlsx']]));
 assert.throws(()=>missingAttachments(x,[['旧版TWF0103.xlsx']]));
 assert.throws(()=>missingAttachments({config:{form:c}},[]));
 console.log('B/C 双表、合计覆盖第八行、缺表、补缺及重复附件拦截通过');
}finally{rmSync(out,{recursive:true,force:true})}
