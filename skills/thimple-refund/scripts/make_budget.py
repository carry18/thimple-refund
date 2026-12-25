#!/usr/bin/env python3
"""从 invoices.json 生成「单项预算表 + 预算明细」Excel。

用法:
  python3 bin/make_budget.py invoices.json -o 预算明细.xlsx \
      --code 项目编号 --name 暑假学生海外社会实践活动 --dept 学习实践部 [--date 2026-11-22]

结构对齐校团委模板：标题 / 编号·部门 / 名称·日期 / 一、资金来源 / 二、支出类别 / 签字栏
第二张表「预算明细」逐票列出，便于核对。
"""
import argparse
import json
import os
import re
from collections import OrderedDict
from datetime import date

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, Side
from openpyxl.utils import get_column_letter

THIN = Side(style="thin")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)


TAXI_RE = re.compile(r"出租|网约车|滴滴|打车|的士|车费")
# 交通票据附带保险（航意/乘意/延误等附加产品）：按口径不予报销；
# 只有为实践单独购买的保险（发票+保单）才计入保险费
ATTACHED_INS_RE = re.compile(r"航意|航空意外|乘意|延误险|交通意外|旅程意外|随行保")
# 超席别：一等座及以上按同行程二等座价报销（差额自付），金额需人工/查价核减
OVER_CLASS_RE = re.compile(r"一等座|商务座|特等座|优选一等")


def is_attached_insurance(content: str, seller: str, cat: str) -> bool:
    # 关键词本身即保险附加产品（航意/乘意/延误险…），不限定先被归进保险费——
    # 「航空意外险」会先被「航空」归进交通费，所以按文本直接判
    return bool(ATTACHED_INS_RE.search(f"{content} {seller}"))

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
RULES_DIR = os.path.normpath(os.path.join(SCRIPTS_DIR, "..", "resources", "rules", "practice"))


def load_practice_rules(type_id: str) -> dict:
    """按实践类型加载 resources/rules/practice/<type>.json；不存在即报错并列出可用类型。"""
    path = os.path.join(RULES_DIR, f"{type_id}.json")
    if not os.path.exists(path):
        available = sorted(f[:-5] for f in os.listdir(RULES_DIR) if f.endswith(".json"))
        raise SystemExit(f"未知实践类型：{type_id}（可用：{', '.join(available)}；规则库见 resources/rules/）")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def resolve_rate(cli_value, profile: dict, builtin: float, label: str) -> float:
    """补助标准取值优先级：命令行 > 规则 JSON > 内置默认。JSON 标『待确认』时告警。"""
    if cli_value is not None:
        return cli_value
    if profile and profile.get("标准") is not None:
        if profile.get("状态") == "待确认":
            print(f"  ⚠ {label}补助标准 {profile['标准']} {profile.get('单位','')} 为『待确认』口径：{profile.get('备注','')}")
        return float(profile["标准"])
    return builtin


def is_taxi(content: str, seller: str) -> bool:
    """打车类发票：按口径不报销，改以交通补助形式发放。"""
    return bool(TAXI_RE.search(f"{content} {seller}"))


def categorize(content: str, seller: str, kind: str) -> str:
    """按发票内容/开票方归类到支出类别（可按实际财务口径调整）。"""
    text = f"{content} {seller} {kind}"
    rules = [
        ("住宿费", ("住宿", "酒店", "宾馆", "房费", "民宿")),
        # 铁路票的"发票内容"只有车次与席别（惠政-郑州东-颍上北-G1905-二等座），必须靠这两类线索
        ("交通费", ("机票", "航空", "铁路", "火车", "高铁", "车费", "出租车", "巴士", "行程", "客运",
                  "二等座", "一等座", "商务座", "二等卧", "一等卧", "硬卧", "软卧", "无座",
                  "机场", "航班", "舱", "首都", "白云", "禄口", "虹桥", "浦东", "宝安", "天府", "江北", "咸阳")),
        ("保险费", ("保险", "保单")),
        ("会议费", ("会议", "会务")),
        ("印刷费", ("印刷", "打印")),
        ("租赁费", ("租赁", "租车")),
    ]
    for name, keys in rules:
        if any(k in text for k in keys):
            return name
    # 车次号：G/D/C/Z/T/K + 数字（如 G1905、D7）
    if re.search(r"(?<![A-Za-z0-9])[GDCZTK]\d{1,4}(?![0-9])", text):
        return "交通费"
    return "其他商品和服务支出"


def owner_of(inv: dict) -> str:
    content = str(inv.get("内容") or inv.get("发票内容") or "")
    head = content.split("-")[0].strip()
    return head if 2 <= len(head) <= 4 and all("\u4e00" <= c <= "\u9fa5" for c in head) else ""


def money(v):
    try:
        return round(float(str(v).replace(",", "")), 2)
    except (TypeError, ValueError):
        return 0.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("invoices")
    ap.add_argument("-o", "--out", default="预算明细.xlsx")
    ap.add_argument("--code", default="")
    ap.add_argument("--name", default="")
    ap.add_argument("--dept", default="")
    ap.add_argument("--date", default=date.today().strftime("%Y年%m月%d日"))
    ap.add_argument("--days", type=int, default=0, help="实践天数（需人工核对）")
    ap.add_argument("--teachers", type=int, default=0, help="老师/辅导员人数（交通补助 80/人/天）")
    ap.add_argument("--students", type=int, default=0, help="课程型学生人数（公杂费 50+10）")
    ap.add_argument("--teacher-rate", type=float, default=None, help="覆盖规则 JSON 与内置默认")
    ap.add_argument("--student-rate", type=float, default=None, help="覆盖规则 JSON 与内置默认")
    ap.add_argument("--type", dest="ptype", default="",
                    help="实践类型（resources/rules/practice/ 下的 id，如 domestic-vacation / term-time / overseas）")
    args = ap.parse_args()

    rules = None
    if args.ptype:
        rules = load_practice_rules(args.ptype)
        print(f"实践类型：{rules.get('名称', args.ptype)}（{args.ptype}）")
        if rules.get("走网上报销系统") is False:
            print("  ⚠ 该类型不走网上报销系统上传链路（院系自审发票），预算表仅按人头核算参考，详见规则 JSON")
        profiles = (rules.get("补助") or {}).get("档位") or {}
        if not profiles and (args.teachers or args.students):
            print(f"  ⚠ {(rules.get('补助') or {}).get('说明', '该类型无补助档位')}，已忽略 --teachers/--students")
            args.teachers = args.students = 0
        args.teacher_rate = resolve_rate(args.teacher_rate, profiles.get("带队辅导员"), 80.0, "带队辅导员")
        args.student_rate = resolve_rate(args.student_rate, profiles.get("课程型学生"), 60.0, "课程型学生")
        days_note = (rules.get("补助") or {}).get("天数口径")
        if days_note and (args.teachers or args.students):
            print(f"  · 补助天数口径：{days_note}")
    else:
        args.teacher_rate = 80.0 if args.teacher_rate is None else args.teacher_rate
        args.student_rate = 60.0 if args.student_rate is None else args.student_rate

    invoices = json.load(open(args.invoices, encoding="utf-8"))
    rows = []
    for inv in invoices:
        no = str(inv.get("发票号") or "")
        amount = money(inv.get("金额") or inv.get("票面金额"))
        content = str(inv.get("内容") or inv.get("发票内容") or "")
        seller = str(inv.get("开票方") or inv.get("开票方名称") or "")
        cat = categorize(content, seller, str(inv.get("类型") or ""))
        if rules:
            # 类型级类目映射（如学期中租车算交通费）
            cat = {k: v for k, v in (rules.get("类目映射") or {}).items() if isinstance(v, str)}.get(cat, cat)
        taxi = is_taxi(content, seller)
        attached_ins = is_attached_insurance(content, seller, cat)
        over_class = bool(OVER_CLASS_RE.search(f"{content} {seller}"))
        if taxi:
            cat = "打车（不予报销）"
        elif attached_ins:
            cat = "交通附带保险（不予报销）"
        rows.append({
            "归属": owner_of(inv) or str(inv.get("经手人") or ""),
            "类别": cat, "发票号": no, "日期": str(inv.get("开票日期") or ""),
            "开票方": seller, "内容": content, "金额": amount,
            "来源": str(inv.get("来源") or "本人"),
            "附件数": inv.get("附件数", 0),
            "处理": ("不予报销，按补助发放" if taxi
                    else "不予报销（附加产品）" if attached_ins
                    else "计入（超席别，按二等座价核减，查 hsr-reference-fares）" if over_class
                    else "计入"),
        })

    EXCLUDED = ("打车（不予报销）", "交通附带保险（不予报销）")
    totals = OrderedDict()
    for r in rows:
        if r["类别"] in EXCLUDED:
            continue
        totals[r["类别"]] = round(totals.get(r["类别"], 0) + r["金额"], 2)

    # 补助类支出（不进票据合计）：交通补助 80 元/人/天；课程型学生公杂费 50+10
    allowance_rows = []
    if args.teachers or args.students:
        if args.teachers:
            allowance_rows.append((
                "交通补助（老师/辅导员）",
                round(args.teachers * args.days * args.teacher_rate, 2),
                f"{args.teachers} 人 × {args.days} 天 × {args.teacher_rate} 元（天数需人工核对）",
            ))
        if args.students:
            allowance_rows.append((
                "公杂费（课程型学生 50+10）",
                round(args.students * args.days * args.student_rate, 2),
                f"{args.students} 人 × {args.days} 天 × {args.student_rate} 元（50 餐补 + 10 交通；天数需人工核对）",
            ))
    grand = round(sum(totals.values()) + sum(v for _, v, _ in allowance_rows), 2)

    wb = Workbook()
    ws = wb.active
    ws.title = "预算表"
    for col, width in zip("ABCD", (30, 46, 18, 34)):
        ws.column_dimensions[col].width = width

    ws.merge_cells("A1:D1")
    ws["A1"] = "2026年共青团清华大学委员会单项预算表"
    ws["A1"].font = Font(bold=True, size=15)
    ws["A1"].alignment = CENTER
    ws.row_dimensions[1].height = 30

    ws["A2"] = f"单项预算编号：{args.code}"
    ws["D2"] = f"填报部门：{args.dept}"
    ws["A2"].alignment = LEFT
    ws["D2"].alignment = LEFT
    ws.merge_cells("B3:C3")
    ws["A3"] = "单项预算名称（工作/活动名称）："
    ws["B3"] = args.name
    ws["D3"] = f"填报日期：{args.date}"
    ws["B3"].alignment = LEFT
    ws["D3"].alignment = LEFT

    ws["A4"] = "一、资金来源"
    ws["B4"] = "经费项目名称\n（经费项目编号）"
    ws["C4"] = "预算金额（元）"
    ws["D4"] = "备注"
    for c in ("A4", "B4", "C4", "D4"):
        ws[c].font = Font(bold=True)
        ws[c].alignment = CENTER
        ws[c].border = BORDER

    sources = ["1.学校拨款-清华大学", "2.支持经费-清华大学", "3.捐赠（赞助）款-清华大学", "4.捐赠款-清华大学教育基金会"]
    start = 5
    for i, name in enumerate(sources):
        r = start + i
        ws[f"A{r}"] = name
        ws[f"C{r}"] = None
        for col in "ABCD":
            ws[f"{col}{r}"].border = BORDER
            ws[f"{col}{r}"].alignment = LEFT if col in "ABD" else CENTER
    total_row = start + len(sources)
    ws[f"A{total_row}"] = "合    计"
    ws[f"C{total_row}"] = f"=SUM(C{start}:C{total_row - 1})"
    ws[f"A{total_row}"].font = Font(bold=True)
    for col in "ABCD":
        ws[f"{col}{total_row}"].border = BORDER
        ws[f"{col}{total_row}"].alignment = CENTER if col == "C" else LEFT

    head = total_row + 1
    ws[f"A{head}"] = "二、支出类别"
    ws[f"B{head}"] = "预计支出金额（元）"
    ws[f"C{head}"] = "测算方式"
    ws[f"D{head}"] = "备注"
    for col in "ABCD":
        ws[f"{col}{head}"].font = Font(bold=True)
        ws[f"{col}{head}"].alignment = CENTER
        ws[f"{col}{head}"].border = BORDER

    r = head + 1
    ws[f"A{r}"] = "1.借款与报销"
    ws[f"A{r}"].font = Font(bold=True)
    for col in "ABCD":
        ws[f"{col}{r}"].border = BORDER
    r += 1
    first_item = r
    for cat, amount in totals.items():
        ws[f"A{r}"] = cat
        ws[f"B{r}"] = amount
        ws[f"C{r}"] = f"已上传发票 {sum(1 for x in rows if x['类别'] == cat)} 张，据票面金额汇总"
        for col in "ABCD":
            ws[f"{col}{r}"].border = BORDER
            ws[f"{col}{r}"].alignment = LEFT if col != "B" else CENTER
        r += 1
    taxi_rows = [x for x in rows if x["类别"] == "打车（不予报销）"]
    if taxi_rows:
        ws[f"A{r}"] = "打车发票（不予报销）"
        ws[f"B{r}"] = 0
        ws[f"C{r}"] = f"共 {len(taxi_rows)} 张 ¥{sum(x['金额'] for x in taxi_rows):,.2f}，按口径改发补助，不经本栏报销"
        for col in "ABCD":
            ws[f"{col}{r}"].border = BORDER
            ws[f"{col}{r}"].alignment = LEFT if col != "B" else CENTER
        r += 1
    ins_rows = [x for x in rows if x["类别"] == "交通附带保险（不予报销）"]
    if ins_rows:
        ws[f"A{r}"] = "交通附带保险（不予报销）"
        ws[f"B{r}"] = 0
        ws[f"C{r}"] = f"共 {len(ins_rows)} 张 ¥{sum(x['金额'] for x in ins_rows):,.2f}，属机票/车票附加产品，按口径不予报销"
        for col in "ABCD":
            ws[f"{col}{r}"].border = BORDER
            ws[f"{col}{r}"].alignment = LEFT if col != "B" else CENTER
        r += 1
    # 2.银行代发：补助类（打给个人）
    ws[f"A{r}"] = "2.银行代发"
    ws[f"A{r}"].font = Font(bold=True)
    for col in "ABCD":
        ws[f"{col}{r}"].border = BORDER
    r += 1
    for label, amount, basis in allowance_rows:
        ws[f"A{r}"] = label
        ws[f"B{r}"] = amount
        ws[f"C{r}"] = basis
        for col in "ABCD":
            ws[f"{col}{r}"].border = BORDER
            ws[f"{col}{r}"].alignment = LEFT if col != "B" else CENTER
        r += 1
    # 3.转拨经费：本次不涉及
    ws[f"A{r}"] = "3.转拨经费"
    ws[f"B{r}"] = 0
    ws[f"C{r}"] = "不涉及（垫付与旅行社代订机酒均走「1.借款与报销」）"
    for col in "ABCD":
        ws[f"{col}{r}"].border = BORDER
        ws[f"{col}{r}"].alignment = LEFT if col != "B" else CENTER
    r += 1
    ws[f"A{r}"] = "合    计"
    ws[f"B{r}"] = f"=SUM(B{first_item}:B{r - 1})"
    ws[f"A{r}"].font = Font(bold=True)
    for col in "ABCD":
        ws[f"{col}{r}"].border = BORDER
        ws[f"{col}{r}"].alignment = CENTER if col == "B" else LEFT

    sign = r + 2
    ws[f"A{sign}"] = "部门负责人签字："
    ws[f"B{sign}"] = "分管副书记签字："
    ws[f"C{sign}"] = "（5万元及以上或属于其他“三重一大”决策事项范围）"
    ws[f"A{sign + 2}"] = "    年    月    日"
    ws[f"B{sign + 2}"] = "    年    月    日"
    ws[f"C{sign + 2}"] = "    年    月    日"

    # 明细表
    det = wb.create_sheet("预算明细")
    headers = ["序号", "归属", "支出类别", "发票号", "开票日期", "开票方", "发票内容", "金额（元）", "来源", "附件数"]
    widths = (6, 10, 18, 24, 12, 34, 46, 12, 14, 8)
    for i, (h, w) in enumerate(zip(headers, widths), 1):
        cell = det.cell(row=1, column=i, value=h)
        cell.font = Font(bold=True)
        cell.alignment = CENTER
        cell.border = BORDER
        det.column_dimensions[get_column_letter(i)].width = w
    for idx, x in enumerate(rows, 1):
        values = [idx, x["归属"], x["类别"], x["发票号"], x["日期"], x["开票方"], x["内容"], x["金额"], x["来源"], x["附件数"]]
        for col, v in enumerate(values, 1):
            cell = det.cell(row=idx + 1, column=col, value=v)
            cell.border = BORDER
            cell.alignment = LEFT if col in (2, 3, 6, 7, 9) else CENTER
            if col == 8:
                cell.number_format = "#,##0.00"
    last = len(rows) + 1
    det.cell(row=last + 1, column=1, value="合计").font = Font(bold=True)
    det.merge_cells(start_row=last + 1, start_column=1, end_row=last + 1, end_column=7)
    total_cell = det.cell(row=last + 1, column=8, value=f"=SUM(H2:H{last})")
    total_cell.font = Font(bold=True)
    total_cell.number_format = "#,##0.00"
    det.freeze_panes = "A2"
    det.auto_filter.ref = f"A1:J{last}"

    wb.save(args.out)
    print(f"已生成 {args.out}：{len(rows)} 张发票，合计 ¥{grand:,.2f}")
    for cat, amount in totals.items():
        print(f"  {cat}: ¥{amount:,.2f}")


if __name__ == "__main__":
    main()
