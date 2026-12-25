#!/usr/bin/env python3
"""超席别车票的二等座比价核查（同批次参照优先，12306 实时查价兜底）。

读取 invoices.json，筛出一等座及以上席别的铁路票，按「同行程二等座最高价」
给出应报上限与核减额。取价优先级：
  1. 同批次同学同行程的二等座票（历史真实价，最准，不耗网络）；
  2. 12306 实时查价（vendor/fare_query.py，预售期窗口最高价，偏保守）；
  3. resources/rules/unified/hsr-reference-fares.json 离线参照价；
  4. 都查不到标「待查」。结果写 <输出目录>/fare-check.json。

用法：
  python3 fare_check.py invoices.json [--days 7] [--out 输出目录]
"""
import argparse
import json
import os
import re
import sys
from datetime import date
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS_DIR / "vendor"))
try:
    from fare_query import FareClient
except ImportError:
    sys.exit("缺少依赖：pip3 install requests（12306 查价客户端 vendor/fare_query.py 需要）")

OVER_CLASS = re.compile(r"一等座|商务座|特等座|优选一等|一等卧|软卧|高级软卧|动卧")
# 内容格式：姓名-出发站-到达站-车次-席别-日期-时间（extract/invoice-pdf 产出）
CONTENT_RE = re.compile(
    r"^(?P<name>[一-龥A-Za-z·]{2,20})-(?P<frm>[^-]+)-(?P<to>[^-]+)-"
    r"(?P<train>[GDCZTK]?\d{1,5})-(?P<seat>[^-]+)")
REF_FARES = SCRIPTS_DIR.parent / "resources" / "rules" / "unified" / "hsr-reference-fares.json"


def load_ref_fares():
    """离线参照价：{实践地: 价格}（北京↔实践地，审核口径取高）。"""
    if not REF_FARES.exists():
        return {}
    data = json.load(open(REF_FARES, encoding="utf-8"))
    out = {}
    for item in data.get("参考价", []):
        try:
            out[item["实践地"]] = float(item["参考最高二等座"])
        except (KeyError, TypeError, ValueError):
            continue
    return out


def norm_city(station: str) -> str:
    """站名 → 城市名（去 东/南/西/北/站 后缀，如 上海虹桥→上海）。"""
    s = re.sub(r"站$", "", station.strip())
    return re.sub(r"(东|南|西|北)$", "", s)


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("invoices")
    ap.add_argument("--days", type=int, default=7, help="查价窗口天数（≥7 覆盖全周浮动票价）")
    ap.add_argument("--out", default=os.environ.get("WSBX_STATE_DIR", "."))
    args = ap.parse_args()

    invoices = json.load(open(args.invoices, encoding="utf-8"))

    def parse(inv):
        content = str(inv.get("内容") or inv.get("发票内容") or "")
        m = CONTENT_RE.match(content)
        if not m:
            return None
        seat = str(inv.get("席别") or "") or m.group("seat")
        return m, seat, float(str(inv.get("金额") or 0) or 0)

    # 同批次二等座参照：OD（站名精确 + 城市归一两种键）→ 该行程二等座票价与来源
    batch = {}
    for inv in invoices:
        parsed = parse(inv)
        if not parsed:
            continue
        m, seat, amount = parsed
        if seat != "二等座":
            continue
        src = f"同批次·{m.group('name')} {m.group('train')} 二等座"
        for key in ((m.group("frm"), m.group("to")),
                    (norm_city(m.group("frm")), norm_city(m.group("to")))):
            cur = batch.get(key)
            if cur is None or amount > cur[0]:  # 同行程多张取高（口径取高不取低）
                batch[key] = (amount, src)

    rows = []
    for inv in invoices:
        parsed = parse(inv)
        if not parsed:
            continue
        m, seat, amount = parsed
        if not OVER_CLASS.search(seat):
            continue
        rows.append({
            "发票号": str(inv.get("发票号") or ""), "姓名": m.group("name"),
            "frm": m.group("frm"), "to": m.group("to"),
            "train": m.group("train"), "seat": seat, "实付": amount,
        })

    if not rows:
        print("没有一等座及以上席别的车票，无需比价。")
        return

    print(f"══ 超席别比价核查（{len(rows)} 张；同批次二等座优先，其次 12306 实时，窗口 {args.days} 天）══")
    ref = load_ref_fares()
    client = None
    report = []
    for r in rows:
        item = dict(r)
        # 1) 同批次同学同行程二等座（历史真实价，站名精确优先于城市归一）
        hit = batch.get((r["frm"], r["to"])) or batch.get((norm_city(r["frm"]), norm_city(r["to"])))
        if hit:
            item.update(二等座上限=hit[0], 依据=hit[1])
        else:
            # 2) 12306 实时查价（预售期窗口最高价）
            try:
                if client is None:
                    client = FareClient()
                q = client.max_fare_range(r["frm"], r["to"], days=args.days)
                item.update(二等座上限=q["price"],
                            依据=f"12306实时·{q['train']}·{q['from_station']}→{q['to_station']}·{q['query_date']}查")
            except Exception as e:  # noqa: BLE001 —— 单段失败不拖垮整批
                # 3) 离线参照价表
                fc, tc = norm_city(r["frm"]), norm_city(r["to"])
                ref_hit = ref.get(fc) if tc == "北京" else ref.get(tc) if fc == "北京" else None
                if ref_hit:
                    item.update(二等座上限=ref_hit, 依据=f"离线参照价·北京↔{fc if tc == '北京' else tc}")
                else:
                    item.update(二等座上限=None, 依据=f"查询失败（{e}），待人工查 12306")
        cap, paid = item["二等座上限"], r["实付"]
        if cap is None:
            item.update(应报=None, 核减=None, 结论="待查")
        else:
            item["应报"] = round(min(paid, cap), 2)
            item["核减"] = round(max(paid - cap, 0), 2)
            item["结论"] = "核减" if paid > cap else "无需核减"
        report.append(item)
        cap_s = f"{cap:.2f}" if cap is not None else "—"
        ded_s = f"-{item['核减']:.2f}" if item.get("核减") else "0"
        print(f"  {r['姓名']} {r['frm']}→{r['to']} {r['train']} {r['seat']}"
              f"  实付 {paid:.2f}  二等座上限 {cap_s}  核减 {ded_s}  [{item['依据']}]")

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    path = out / "fare-check.json"
    json.dump({"time": date.today().isoformat(), "口径": "一等座及以上按同行程二等座最高价报销，差额自付",
               "rows": report}, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    need = sum(1 for x in report if x["结论"] == "核减")
    wait = sum(1 for x in report if x["结论"] == "待查")
    print(f"\n核减 {need} 张，待人工查价 {wait} 张，明细：{path}")


if __name__ == "__main__":
    main()
