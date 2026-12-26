"""Read an official TWF0102 or fill a new copy. Never overwrite the template."""
from pathlib import Path
import json,sys,openpyxl,re
from decimal import Decimal
from io import BytesIO
from travel_forms import b_expenses, settlement_lines
from zipfile import ZipFile, ZIP_DEFLATED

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
    if o.get('year'):s['A1']=str(o['year'])+'年'+str(s['A1'].value).strip().removeprefix('年')
    o['expenses']=b_expenses(o['expenses'],o.get('facts',{}))
    seen=set()
    for r in o['sources']:
        i=r['row']
        require(i in (7,8,9,10) and i not in seen and (r.get('project') or o.get('preview') is True),'资金来源行或经费项目待核实')
        seen.add(i)
        for j,v in enumerate([r.get('project'),float(money(r['amount'])),r.get('note')],2):put(s.cell(i,j),v)
    require(len(o['expenses'])<=8,'明细超过8行，请核实扩展模板')
    for i,r in enumerate(o['expenses'],14):
        require(r.get('category') and r.get('calculation'),'支出类别或计算方式缺失')
        for j,v in enumerate([r['category'],float(money(r['amount'])),r['calculation'],r.get('note')],1):put(s.cell(i,j),v)
    s['C11']='=SUM(C7:C10)'
    s['B26']='=SUM(B14:B21,B23,B25)'
    for other in wb:
        if other!=s:other.sheet_state='hidden'
    for i in [4,5,7,8,9,10,*range(14,22)]:s.row_dimensions[i].height=38 if i in range(14,22) else 30
    from copy import copy
    for row in s.iter_rows(min_row=4,max_row=21,max_col=4):
        for c in row:
            fmt=copy(c.alignment);fmt.wrap_text=True;c.alignment=fmt
    s.sheet_properties.pageSetUpPr.fitToPage=True
    s.page_setup.scale=None
    s.page_setup.fitToWidth=s.page_setup.fitToHeight=1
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
start,income,first,end=settlement_lines(s)
source=sum(val('C'+str(i)) for i in range(start,income))
spent=sum(val('B'+str(i)) for i in range(first,end))
require(source==spent and spent>0,'资金来源与实际支出不平或为空')
for key,total in [('C'+str(income),source),('B'+str(end),spent)]:
    if key.startswith('C') and s[key].value is None:
        print('资金合计未填，已按来源明细独立核算',file=sys.stderr)
        continue
    expr=s[key].value
    if s[key].data_type=='f':
        if expr=='=SUM(C7:C10)' and key=='C11':actual=source
        elif expr=='=SUM(B14:B21,B23,B25)' and key=='B26':actual=spent-val('B22')-val('B24')
        elif key.startswith('B') and re.fullmatch(r'=B\d+(?:\+B\d+)*',expr):actual=sum(val(k) for k in expr[1:].split('+'))
        else:actual=val(key)
    else:actual=val(key)
    require(actual==total,'决算表合计不符或公式漏行 '+key)
if new:
    with ZipFile(BytesIO(data)) as z,ZipFile(target,'x',ZIP_DEFLATED) as dst:
        for part in z.namelist():
            raw=z.read(part)
            if part=='xl/worksheets/sheet1.xml':
                for k,v in [('B26',spent),('C11',source)]:
                    tag=('<f>'+s[k].value[1:]+'</f><v>').encode()
                    raw=raw.replace(tag+b'</v>',tag+str(v).encode()+b'</v>')
            dst.writestr(part,raw)
print(spent)
