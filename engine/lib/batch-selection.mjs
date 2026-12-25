// 按批次确定勾选集合。票号始终是字符串，金额始终以分比较。
function numberOf(row) {
  const key = row.发票号;
  if (typeof key !== 'string' || !/^(?:\d{8,25}|[A-Za-z]\d{3}-\d{10})$/.test(key.trim())) throw Error('发票号缺失或不是精确字符串');
  return key.trim();
}

function cents(row) {
  const value = String(row.金额 ?? row.票面金额).trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value)) throw Error('金额格式异常');
  const [whole, fraction = ''] = value.replaceAll(',', '').split('.');
  const amount = Number(whole + fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount) || amount <= 0) throw Error('非正数或金额超限');
  return amount;
}

export function selectionPlan(batch, wallet) {
  if (!batch.length) throw Error('批次为空');
  const targets = new Map();
  for (const row of batch) {
    const key = numberOf(row);
    if (targets.has(key)) throw Error('批次重复票号');
    targets.set(key, cents(row));
  }
  const seen = new Set(), pending = [], selected = [];
  let totalCents = 0;
  for (const row of wallet) {
    const key = numberOf(row);
    if (seen.has(key)) throw Error('票夹重复票号或翻页未完成');
    seen.add(key);
    if (!targets.has(key)) {
      if (row.checked) throw Error('已有非本批次票据被勾选，保留原选择并暂停');
      continue;
    }
    if ((row.状态 ?? row.发票状态) !== '正常' || row.disabled) throw Error(`票据不可选 …${key.slice(-6)}`);
    if (targets.get(key) !== cents(row)) throw Error(`票面金额不符 …${key.slice(-6)}`);
    totalCents += targets.get(key);
    (row.checked ? selected : pending).push(key);
  }
  if (pending.length + selected.length !== targets.size) throw Error('未找到全部批次票据');
  return {pending, selected, totalCents, excluded: seen.size - targets.size};
}

// 先完整预检，再逐票置为选中；最后必须跨页重新读取，不用点击次数推断成功。
export async function selectBatch(batch, adapter, {apply = false} = {}) {
  const scan = async () => {
    const rows = await adapter.readAll();
    if (rows.some(r => typeof r.checked !== 'boolean' || typeof r.disabled !== 'boolean')) throw Error('复选框状态未知');
    return selectionPlan(batch, rows);
  };
  const plan = await scan();
  if (!apply) return plan;
  for (const key of plan.pending) await adapter.ensureChecked(key);
  const result = await scan();
  if (result.pending.length) throw Error(`跨页回读仍缺 ${result.pending.length} 张，禁止跳转`);
  return result;
}
