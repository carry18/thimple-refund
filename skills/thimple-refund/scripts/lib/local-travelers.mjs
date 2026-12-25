export function travelers(rows, roster, supplied) {
  const people = new Set(), pending = [];
  for (const {name, file, unparsed, raw = '', kind} of rows) {
    if (unparsed) { pending.push(file.split("/").pop()); continue; }
    if (kind !== 'train' && !/铁路电子客票|机票|航空运输电子客票|航空客运|客运服务|汽车客票/.test((raw + file.split('/').pop()).replace(/\s/g,''))) continue;
    const person = name?.trim();
    if (!person || /^(团队票|未知|未识别|未归组)$/.test(person)) pending.push(file.split('/').pop());
    else people.add(person);
  }
  return {行程人:[...people],人数:people.size,名单内未匹配交通票:supplied ? roster.filter(n=>!people.has(n)) : '未提供名单',
    名单外:supplied ? [...people].filter(n=>!roster.includes(n)) : '未提供名单',待核实:pending};
}

// 只用于对话展示，禁止直接作为补人或收款授权依据。
export function overview(local, roster, evidence) {
  const sources = new Map();
  function add(name, tag) {
    name = String(name || '').trim();
    if (!name || /^(团队票|未识别|未归组|未知|姓名|入住时间|开票人|收款人)$/.test(name) || /\d/.test(name)) return;
    if (!sources.has(name)) sources.set(name,new Set());
    sources.get(name).add(tag);
  }
  for (const n of roster) add(n,'名单');
  for (const n of local.行程人) add(n,'交通票');
  for (const {guest,text='',weak=false} of evidence) {
    const t=text.normalize('NFKC');
    add(guest,'住宿');
    for (const m of t.matchAll(/(?:入住人|住宿人|订单姓名|旅客姓名|乘机人)\s*:?\s*([\u4e00-\u9fff]{2,4})(?![\u4e00-\u9fff])|([\u4e00-\u9fff]{2,4})\s*[;，,]\s*入住时间/g))
      add(m[1]||m[2], weak?'待核实':/旅客|乘机/.test(m[0])?'交通明细':'住宿');
    if (/航班|乘机人|客人姓名/.test(t)) {
      for(const m of t.matchAll(/(?:^|\s)([\u4e00-\u9fff]{2,4})\s+\d{17}[\dXx](?!\d)/g))
        add(m[1],weak?'待核实':'交通明细');
    }
    for(const m of t.matchAll(/(?:本人|姓名)\s*:\s*([\u4e00-\u9fff]{2,4})(?![\u4e00-\u9fff])/g)) add(m[1],'待核实');
  }
  const all=[...sources.keys()], confirmed=all.filter(n=>[...sources.get(n)].some(t=>t!=='待核实'));
  const pending=all.filter(n=>!confirmed.includes(n));
  const list=a=>a.join('、')||'无';
  const text=[
    '本批共识别到 '+all.length+' 个姓名（含待核实）｜'+(all.length?list(all):'未识别，请核查材料'),
    '实名交通票｜'+list(local.行程人),
    '未匹配个人交通票的名单、住宿或交通明细人员｜'+list(confirmed.filter(n=>!local.行程人.includes(n))),
    '身份待核实｜'+list(pending),
    '名单外｜'+(local.名单外==='未提供名单'?'未提供名单':list(confirmed.filter(n=>!roster.includes(n)))),
    '票据待核实｜'+list(local.待核实.map(f=>f.replace(/\d{6,}/g,'***')))
  ].join('\n');
  return {总体人员:all,来源:Object.fromEntries(all.map(n=>[n,[...sources.get(n)]])),待核实人员:pending,对话摘要:text};
}
