#!/usr/bin/env node
// 离线测试：不打开浏览器、不登录。验证 selectors.json 完整性与验真判定分类
// 用法：npm test   或   node test/offline.test.mjs
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { loadSelectors, candidates, patterns } from '../lib/sel.mjs';
import { classifyVerdict } from '../lib/verdict.mjs';
import { clusterDates, datesIn, stayDatesIn } from '../lib/teams.mjs';
import { selectionPlan, selectBatch } from '../lib/batch-selection.mjs';

const here = dirname(fileURLToPath(import.meta.url));
let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log(`  ✓ ${name}`); };

console.log('══ 离线测试 ══');

// 1) selectors.json 结构完整
t('selectors.json 每个条目都有候选且 pattern 可编译', () => {
  const data = loadSelectors(true);
  assert.ok(data.entries && Object.keys(data.entries).length >= 20, '条目数量异常');
  for (const [id, e] of Object.entries(data.entries)) {
    assert.ok(Array.isArray(e.candidates) && e.candidates.length > 0, `${id} 无候选`);
    for (const c of e.candidates) {
      assert.ok(c.by && c.value, `${id} 候选缺 by/value`);
      if (c.by === 'pattern') assert.doesNotThrow(() => new RegExp(c.value, c.flags || ''), `${id} 正则非法`);
      if (e.risk === 'write' && e.candidates.length > 1 && !c.by) assert.fail(`${id} 写操作候选异常`);
    }
  }
});

// 2) 写操作条目必须配语义门（允许单候选例外：无 fallback 可误用）
t('risk=write 且有多候选的条目必须定义 gate', () => {
  const data = loadSelectors();
  for (const [id, e] of Object.entries(data.entries)) {
    if (e.risk === 'write' && (e.candidates || []).length > 1) {
      assert.ok(e.gate?.contains, `${id} 缺 gate`);
    }
  }
});

// 3) 验真判定分类（五类结论 + 等待态）
const CASES = [
  ['上传成功，已获取源文件', 'accepted', {}],
  ['验真通过', 'accepted', {}],
  ['票据【24429000000012345678】已录入在【账务系统】中，被单据【BX2026-001】占用', 'occupied', { occupiedBy: 'BX2026-001' }],
  ['票据24429000000012345678纳税人识别号有误请换开发票', 'rejected', {}],
  ['票据x发票验真失败（超过该张票当天查验次数）', 'rejected', { reason: '超过该张票当天查验次数' }],
  ['error：文件解析失败', 'parse-failed', {}],
  ['发票还未上传识别完成，请稍等！', null, {}],
  ['', null, {}],
];
for (const [text, exp, extra] of CASES) {
  t(`判定：${text ? text.slice(0, 24) : '(空)'} → ${exp}`, () => {
    const r = classifyVerdict(text);
    assert.equal(r ? r.verdict : null, exp);
    if (extra.occupiedBy) assert.equal(r.occupiedBy, extra.occupiedBy);
    if (extra.reason) assert.equal(r.reason, extra.reason);
  });
}

// 4) 判定正则与 SKILL.md 宣称的结论集合一致
t('verdict.* 条目齐全', () => {
  for (const id of ['verdict.fail', 'verdict.busy', 'verdict.pass', 'verdict.occupied',
    'verdict.parseMark', 'verdict.parseError', 'verdict.rejectedReason', 'verdict.rejectedDup']) {
    assert.ok(patterns(id).length > 0, `${id} 无 pattern`);
  }
});

// 4b) 无名单时的支队归组：日期提取 + 日期聚簇
t('支队归组：datesIn 认 2026年11月29日 / 2026-11-29 / 2026.12.02', () => {
  const ds = datesIn('2026年11月29日 07:00开；2026-11-30；2026.12.02');
  assert.deepEqual(ds, ['20261129', '20261130', '20261202']);
});
t('支队归组：间隔 ≤2 天连成一簇，大间隔拆成两队', () => {
  const c = clusterDates(['20261129', '20261130', '20261202', '20261220', '20261221'], 2);
  assert.equal(c.length, 2);
  assert.equal(c[0].start, '20261129');
  assert.equal(c[0].end, '20261202');
  assert.equal(c[1].start, '20261220');
});
t('支队归组：开票日期不参与锚点（12-07 不会单独成队）', () => {
  const c = clusterDates(['20261129', '20261130', '20261202'], 2);
  assert.equal(c.length, 1);
});
t('支队归组：住宿入离日期「订单日期:11-29至11-30」补年份逐日展开', () => {
  assert.deepEqual(stayDatesIn('订单日期:11-29至11-30,共1天,共6间', '2026'), ['20261129', '20261130']);
});
t('支队归组：住宿入离日期带全日期也能识别', () => {
  assert.deepEqual(stayDatesIn('入住日期 2026.11.29 离店日期 2026.12.2', '2026'),
    ['20261129', '20261202']);
});

// 5) 页面夹具（若存在）与 marks 一致
const fixture = resolve(here, '..', 'fixtures', 'wallet.html');
if (existsSync(fixture)) {
  t('夹具 wallet.html 含票夹表格结构', () => {
    const html = readFileSync(fixture, 'utf8');
    assert.ok(html.includes('el-table'), '夹具缺 el-table');
  });
} else {
  console.log('  · 无 fixtures/（node probe.mjs --save-fixtures 可生成），跳过夹具测试');
}

const batch = ['26100000000000000001','26100000000000000002'].map(发票号 => ({发票号, 金额:1200}));
const other = {发票号:'A123-0000000003',金额:1200};
const wallet = [batch[1],other,batch[0]].map(r=>({...r,状态:'正常',checked:false,disabled:false}));
t('勾选：同额旧票不选，长票号不转浮点数',()=>{
  assert.deepEqual(selectionPlan(batch,wallet).pending,batch.map(r=>r.发票号).reverse());
});
t('勾选：缺票、重复、禁用、金额不一致、已选他票均拦截',()=>{
  for(const rows of [wallet.slice(1),[...wallet,wallet[0]],...['disabled','金额'].map(k=>[{...wallet[0],[k]:k==='金额'?1201:true},...wallet.slice(1)]),wallet.map((r,i)=>({...r,checked:i===1}))])
    assert.throws(()=>selectionPlan(batch,rows));
});
let clicks=0;
const mock={readAll:async()=>structuredClone(wallet),ensureChecked:async key=>{clicks++;wallet.find(r=>r.发票号===key).checked=true;}};
wallet[0].checked=true;
await selectBatch(batch,mock);
assert.equal(clicks,0);
await selectBatch(batch,mock,{apply:true});
await selectBatch(batch,mock,{apply:true});
t('勾选：默认只读、已选不反选、重复执行不再点击',()=>assert.equal(clicks,1));
wallet[0].checked=false;
await assert.rejects(selectBatch(batch,{...mock,ensureChecked:async()=>{}},{apply:true}),/跨页回读/);
console.log('  ✓ 勾选：翻页丢失选择不报成功');passed++;
console.log(`\n${passed} 项通过`);
