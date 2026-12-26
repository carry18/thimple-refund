"""Generate a domestic TWF0103 from explicit entries or read an existing workbook."""
import json,sys
from pathlib import Path
from decimal import Decimal
import openpyxl
from twf0103 import save_domestic, representative_rows
def amount(x):
    v=Decimal(str(x))
    if not v.is_finite() or v<0 or v!=v.quantize(Decimal('0.01')):
        raise ValueError('金额无效')
    return v
def require(ok,msg):
    if not ok:raise ValueError(msg)
o=json.load(sys.stdin)
target=Path(o['file'])
sheet=o.get('sheet','样例-国内差旅')
cell=o.get('totalCell','E11')
if o.get('rows') and not target.exists():
    grouped=representative_rows(o['rows'],o.get('nextPerson'),o.get('nextId'),o.get('representative'),o.get('payments'))
    require(sheet=='样例-国内差旅' and cell=='E11' and len(grouped)<=5,'仅内置国内差旅模板支持自动制表，归并后超过5行请使用已核实表格')
    wb=openpyxl.load_workbook(Path(__file__).parent.parent/'resources/templates/TWF0103-reimbursement.xlsx')
    ws=wb[sheet]
    for k,v in o.get('fields',{}).items():
        require(k in ('A2','E2','K2','A3','E3','K3','D12','H12','K12'),'未知表头')
        require(not str(v).startswith('='),'表头不能包含公式')
        ws[k]=str(v) if k in ('D12','H12','K12') else ws[k].value.split('：')[0]+'：'+str(v)
    for i in range(6,11):ws[f'G{i}']=None
    for i,r in enumerate(grouped,6):
        require(len(r)==11 and not any(isinstance(x,str) and x.startswith('=') for x in r),'每行需提供 B 至 L 的11项原始值')
        require(r[0] and r[2] and (r[1] or (r[2]=='包干补助' and r[4]==0)) and r[8] and amount(r[3])>0 and amount(r[3])==sum(amount(x or 0) for x in r[5:8]),'行金额或收款方缺失、分配不平')
        require(isinstance(r[4],int) and r[4]>=0,'附票数量无效')
        for j,v in enumerate(r,2):
            if j in [5,7,8,9] and v is not None:v=float(amount(v))
            ws.cell(i,j).value=v
    save_domestic(wb,target)
ws=openpyxl.load_workbook(target,data_only=True)[sheet]
require('委员会报销表' in str(ws['A1'].value),'不是C报销表')
total=ws[cell].value
if sheet=='样例-国内差旅' and cell=='E11':
    raw=openpyxl.load_workbook(target)[sheet]
    if total is None:require(raw[cell].value=='=SUM(E6:E10)','合计公式不可核实')
    rows=[]
    for i in range(6,11):
        x=ws[f'E{i}'].value
        if x is None:
            require(raw[f'E{i}'].value is None and not any(ws[f'{k}{i}'].value for k in 'GHI'),'明细金额缺失')
            continue
        g,h,b=[ws[f'{k}{i}'].value for k in 'GHI']
        if g is None and raw[f'G{i}'].value==f'=E{i}':g=x
        require(amount(x)==sum(amount(v or 0) for v in (g,h,b)),'明细支付分配不平')
        rows.append(amount(x))
    require(total is None or amount(total)==sum(rows),'明细合计与表格不符')
    total=sum(rows)
require(amount(total)>0,'合计无法核实')
print(amount(total))
