from pathlib import Path
import sys,openpyxl
from tempfile import TemporaryDirectory
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from twf0103 import clean_c_sheets,SAMPLES,DETAIL
template=Path(__file__).resolve().parents[2]/'resources/templates/TWF0103-reimbursement.xlsx'
with TemporaryDirectory() as tmp:
    for title in SAMPLES:
        wb=openpyxl.load_workbook(template)
        expected=[(str(v.sqref),v.formula1) for v in wb[title].data_validations.dataValidation]
        clean_c_sheets(wb,title)
        clean_c_sheets(wb,title)
        file=Path(tmp)/'C.xlsx'
        wb.save(file)
        result=openpyxl.load_workbook(file)
        assert result.sheetnames==[title,DETAIL]
        assert result.active.title==title and result.active.sheet_state=='visible'
        assert result[DETAIL].sheet_state=='hidden'
        assert [(str(v.sqref),v.formula1) for v in result.active.data_validations.dataValidation]==expected
    wb=openpyxl.load_workbook(template)
    wb.create_sheet('保留数据')
    try:clean_c_sheets(wb,SAMPLES[1])
    except ValueError:pass
    else:raise AssertionError('未拦截未知工作表')
print('C表三种业务样例清理、隐藏字典、下拉保留及未知页保护通过')
from twf0103 import representative_rows
from copy import deepcopy
a=['国内差旅费','住宿费','同一酒店',100,1,100,None,None,'甲','2025000001',None]
b=a[:8]+['乙','2025000002',None]
pub=['国内差旅费','机票','航程',800,1,None,800,None,'示例单位','001','示例支行']
rail=['国内差旅费','铁路','往返',50,2,50,None,None,'乙','2025000002',None]
source=[pub,a,b,rail]
pay={'对私':[{'姓名':'甲','金额':100,'学号':'2025****01'},{'姓名':'乙','金额':150,'学号':'2025****02'}],'对公':[{'单位':'示例单位','金额':800}]}
original=deepcopy((source,pay))
got=representative_rows(source,'甲',payments=pay)
assert got[0]==pub and len(got)==3 and got[1][3:6]==[200,2,200]
assert all(r[8:]==['甲','2025000001',None] for r in got[1:])
assert (source,pay)==original
assert representative_rows(source,'甲',representative={'name':'乙'},payments=pay)[1][8]=='乙'
for who,number in [('丙',None),('甲','2025000002')]:
    try:representative_rows(source,who,number,payments=pay)
    except ValueError:pass
    else:raise AssertionError('未拦截身份异常')
pay['对私'][0]['金额'],pay['对私'][1]['金额']=150,100
try:representative_rows(source,'甲',payments=pay)
except ValueError:pass
else:raise AssertionError('同总额不同分配不应放行')
print('C表分类归并、代表人核实、公私隔离及支付计划不变测试通过')
