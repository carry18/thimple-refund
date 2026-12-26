"""Read an official TWF0102 or fill a new copy. Never overwrite the template."""
from pathlib import Path
import json,sys,openpyxl,re
from decimal import Decimal
from io import BytesIO

def require(ok,msg):
    if not ok:raise ValueError(msg)
def money(x):
    n=Decimal(str(x))
    require(n.is_finite() and n>=0 and n==n.quantize(Decimal('.01')),'决算金额无效')
    return n
def put(cell,value):
    require(not isinstance(value,str) or not value.startswith('='),'不要在输入字段中传入公式')
    cell.value=value

o=json.load(sys.stdin)
target=Path(o['file'])
name='单项活动决算表'
new=not target.exists()
if new:
    require(o.get('sources') and o.get('expenses'),'缺资金来源或支出明细')
    wb=openpyxl.load_workbook(Path(__file__).parent.parent/'resources/templates/TWF0102-settlement.xlsx')
    s=wb[name]
    require(o.get('activity') and o.get('department'),'缺活动名称或填报部门')
    put(s['B4'],o['activity'])
    put(s['C4'],'填报部门：'+o['department'])
    for k,field in [('A2','number'),('A3','budgetNumber'),('A5','completed'),('C5','date'),('A27','analysis')]:
        if o.get(field):put(s[k],s[k].value.split('：')[0]+'：'+str(o[field]))
    seen=set()
    for r in o['sources']:
        i=r['row']
        require(i in (7,8,9,10) and i not in seen and r.get('project'),'资金来源行或经费项目待核实')
        seen.add(i)
        for j,v in enumerate([r['project'],float(money(r['amount'])),r.get('note')],2):put(s.cell(i,j),v)
    require(len(o['expenses'])<=8,'明细超过8行，请核实扩展模板')
    for i,r in enumerate(o['expenses'],14):
        require(r.get('category') and r.get('calculation'),'支出类别或计算方式缺失')
        for j,v in enumerate([r['category'],float(money(r['amount'])),r['calculation'],r.get('note')],1):put(s.cell(i,j),v)
    s['C11']='=SUM(C7:C10)'
    s['B26']='=SUM(B14:B21,B23,B25)'
    data=BytesIO()
    wb.save(data)
    data=data.getvalue()
else:data=target.read_bytes()
s=openpyxl.load_workbook(BytesIO(data))[name]
cached=openpyxl.load_workbook(BytesIO(data),data_only=True)[name]
require('单项决算表' in str(s['A1'].value),'不是B决算表')
def val(k):
    v=s[k].value
    if v is None:return Decimal(0)
    if s[k].data_type=='f':v=cached[k].value
    require(v is not None,'明细公式没有缓存，需重算')
    return money(v)
source=sum(val('C'+str(i)) for i in range(7,11))
spent=sum(val('B'+str(i)) for i in range(14,26))
require(source==spent and spent>0,'资金来源与实际支出不平或为空')
for key,total in [('C11',source),('B26',spent)]:
    expr=s[key].value
    if s[key].data_type=='f':
        if expr=='=SUM(C7:C10)' and key=='C11':actual=source
        elif expr=='=SUM(B14:B21,B23,B25)' and key=='B26':actual=spent-val('B22')-val('B24')
        elif key=='B26' and re.fullmatch(r'=B\d+(?:\+B\d+)*',expr):actual=sum(val(k) for k in expr[1:].split('+'))
        else:actual=val(key)
    else:actual=val(key)
    require(actual==total,'决算表合计不符或公式漏行 '+key)
if new:
    with target.open('xb') as f:f.write(data)
print(spent)
