"""Shared expense classification. All trip facts come from the batch."""
from decimal import Decimal
from collections import defaultdict
import re
MODES={'机票':'飞机','代订机票费':'飞机','飞机票':'飞机','火车票':'火车','铁路交通费':'火车','高铁票':'高铁','铁路':'火车','长途汽车票':'长途汽车'}
SUB={'餐补':'餐补','伙食补助':'餐补','伙食费补助':'餐补','交通补助':'公杂费','市内交通补助':'公杂费','公杂费':'公杂费','包干补助':'包干补助'}

def c_item(content,purpose,count):
    kind=(content or '').strip()
    if kind in SUB or (not kind and purpose=='包干补助'):
        if count!=0:raise ValueError('包干补助不能混入有票支出')
        return None,'包干补助'
    if not kind:raise ValueError('票据内容缺失')
    return {'代订机票费':'机票','飞机票':'机票','火车票':'铁路交通费','高铁票':'铁路交通费'}.get(kind,kind),purpose

def route_note(trips):
    parts=[]
    for key,label in [('round','往返'),('out','仅报销去程'),('back','仅报销返程')]:
        n=trips.get(key,0)
        if type(n)!=int or n<0:raise ValueError('人数无效')
        if n:parts.append(f'{n}人{label}')
    return '，'.join(parts)

def b_expenses(items,facts):
    grouped={}
    for r in items:
        label=r.get('kind','')
        group='交通' if label in MODES else '住宿' if label in ('酒店','住宿费','住宿') else '补助' if label in SUB else None
        if not group:
            grouped[len(grouped)]=dict(r)
            continue
        k=(r['category'],group)
        row=grouped.setdefault(k,dict(category=r['category'],amount=Decimal(0),parts=[]))
        val=Decimal(str(r['amount']))
        row['amount']+=val
        parts=row['parts']
        if group=='交通':
            if MODES[label] not in parts:parts.append(MODES[label])
            trips=facts.get('trips',{})
            row.update(calculation='、'.join(parts)+('往返' if trips.get('round') else ''),note=route_note(trips))
        elif group=='住宿':
            row.update(calculation=(facts.get('location') or '')+'酒店费用',note=facts.get('lodgingNote'))
        else:
            rate=Decimal(str(r['rate']))
            people,days=r['people'],r['days']
            if not all(type(v)==int and v>0 for v in [people,days]) or rate*people*days!=val:raise ValueError('补助计算依据与金额不符')
            parts.append(f'{SUB[label]}{rate}×{people}×{days}')
            row.update(calculation='，'.join(parts),note=facts.get('allowanceNote'))
    for row in grouped.values():row.pop('parts',None)
    return list(grouped.values())

def settlement_lines(s):
    def find(col,word,start=1):
        return next(i for i in range(start,min(s.max_row,100)+1) if re.sub(r'\s','',str(s[f'{col}{i}'].value)).startswith(word))
    source=find('A','一、资金来源')
    income=find('A','合计',source+1)
    first=find('A','1.借款与报销',income+1)+1
    total=find('A','合计',first)
    return source+1,income,first,total
