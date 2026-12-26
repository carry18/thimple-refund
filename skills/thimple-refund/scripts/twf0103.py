"""TWF0103 delivery rules. Only call on a new copy of the official template."""
from io import BytesIO
from travel_forms import c_item
from decimal import Decimal
from zipfile import ZipFile, ZIP_DEFLATED

DETAIL = '支出类别明细'
SAMPLES = ('样例-日常报销','样例-国内差旅','样例-因公出国（境）')

def clean_c_sheets(wb, selected):
    """Remove unrelated sample sheets, keep the selected name and hidden dictionary."""
    if selected not in SAMPLES or selected not in wb.sheetnames or DETAIL not in wb.sheetnames:
        raise ValueError('C表业务页或支出类别明细缺失')
    if set(wb.sheetnames).difference((*SAMPLES,DETAIL)):
        raise ValueError('发现额外工作表，须先核实，禁止误删')
    remove=set(wb.sheetnames).difference((selected,DETAIL))
    refs=[c.value for s in (wb[selected],wb[DETAIL]) for row in s for c in row if c.data_type=='f']
    refs.extend(v.formula1 for v in wb[selected].data_validations.dataValidation)
    refs.extend(v.attr_text for v in wb.defined_names.values())
    if any(name in str(ref) for name in remove for ref in refs):
        raise ValueError('保留页依赖其他样例，不能删除')
    wb[selected].sheet_state='visible'
    for name in remove:
        wb.remove(wb[name])
    wb[DETAIL].sheet_state='hidden'
    for s in wb:
        s.sheet_view.tabSelected=s.title==selected
    wb.active=wb[selected]
    for v in wb.views:
        v.activeTab=wb.index(wb[selected])
        v.firstSheet=v.activeTab
    return wb[selected]

def save_domestic(wb, target):
    ws=clean_c_sheets(wb,'样例-国内差旅')
    ws.print_area='A1:L17'
    ws.sheet_properties.pageSetUpPr.fitToPage=True
    ws.page_setup.scale=None
    ws.page_setup.fitToWidth=ws.page_setup.fitToHeight=1
    ws.sheet_view.topLeftCell='A1'
    for i,h in {2:32,3:34,6:48,7:42,8:42,9:42,10:42,11:30,12:40}.items():
        ws.row_dimensions[i].height=h
    # Cache the five native SUM formulas for readers that don't recalculate Excel.
    buf=BytesIO()
    wb.save(buf)
    out=BytesIO()
    with ZipFile(buf) as src, ZipFile(out,'w',ZIP_DEFLATED) as dst:
        for part in src.namelist():
            data=src.read(part)
            if part==f'xl/worksheets/sheet{wb.index(ws)+1}.xml':
                for col in 'EFGHI':
                    if ws[col+'11'].value!=f'=SUM({col}6:{col}10)':
                        raise ValueError('合计公式发生变化')
                    total=sum(Decimal(str(ws[col+str(i)].value or 0)) for i in range(6,11))
                    prefix=f'<f>SUM({col}6:{col}10)</f><v>'.encode()
                    if data.count(prefix+b'</v>')!=1:raise ValueError('无法核实合计公式缓存')
                    data=data.replace(prefix+b'</v>',prefix+str(total).encode()+b'</v>')
            dst.writestr(part,data)
    with target.open('xb') as f:f.write(out.getvalue())

def representative_rows(rows, next_person, next_id=None, representative=None, payments=None):
    """Project actual B:L allocations onto C only. Never edit the source plan."""
    from collections import defaultdict
    def amt(v):
        n=Decimal(str(v if v is not None else 0))
        if not n.is_finite() or n<0 or n!=n.quantize(Decimal('.01')):
            raise ValueError('金额须为非负数且精确到分')
        return n
    name=(representative or {}).get('name') if representative else next_person
    sid=(representative or {}).get('sid') if representative else next_id
    private=defaultdict(Decimal)
    public=defaultdict(Decimal)
    ids=set()
    banks=set()
    if representative and representative.get('bank'):banks.add(representative['bank'])
    groups={}
    result=[]
    for row in rows:
        if len(row)!=11 or any(isinstance(v,str) and v.startswith('=') for v in row):
            raise ValueError('每行必须为B至L的原始值')
        category,content,purpose,total,count,g,h,i,who,number,bank=row
        if amt(g):content,purpose=c_item(content,purpose,count)
        g,h,i=map(amt,(g,h,i))
        if not all((category,content or (g and purpose=="包干补助" and count==0),purpose,who)) or type(count)!=int or count<0 or amt(total)!=g+h+i or sum(v>0 for v in (g,h,i))!=1:
            raise ValueError('每行需按费用类别与支付方式分别列示，核实金额和附票数量')
        if not g:
            if h:public[who]+=h
            result.append(list(row))
            continue
        if content and any(c in content for c in ('、','＋','+','及','和')):
            raise ValueError('请先按真实明细拆分复合费用，不推测分摊')
        private[who]+=g
        if who==name and bank:banks.add(bank)
        if who==name and number:ids.add(str(number))
        key=(category,content)
        if key not in groups:
            grouped=[category,key[1],[],Decimal(0),0,Decimal(0),None,None,name,None,None]
            groups[key]=grouped
            result.append(grouped)
        r=groups[key]
        if purpose not in r[2]:r[2].append(purpose)
        r[3]+=g
        r[4]+=count
        r[5]+=g
    if payments is not None:
        for actual,kind,label in [(private,'对私','姓名'),(public,'对公','单位')]:
            expected=defaultdict(Decimal)
            for p in payments[kind]:expected[p[label]]+=amt(p['金额'])
            if actual!=expected:raise ValueError(kind+'实际分配与支付计划不符，不生成C表')
    if groups:
        if sid:ids.add(str(sid))
        if not name or len(ids)!=1 or not next(iter(ids)).isdigit():
            raise ValueError('请核实下一级流转人姓名及完整学号，或指定代表人')
        sid=next(iter(ids))
        if payments is not None:
            matching=[p for p in payments['对私'] if p['姓名']==name]
            if len(matching)>1 or any(str(p.get('学号','')) not in (sid,sid[:4]+'****'+sid[-2:]) for p in matching):
                raise ValueError('代表人学号与支付计划不符')
        if len(banks)>1:raise ValueError('代表人开户行冲突')
        for r in groups.values():
            r[2]='；'.join(r[2])
            r[9]=sid
            r[10]=next(iter(banks),None)
    return result
