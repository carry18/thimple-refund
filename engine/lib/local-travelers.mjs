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
