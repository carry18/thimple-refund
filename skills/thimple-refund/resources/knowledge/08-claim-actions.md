# 报销单网页操作

在 scripts 目录导入 `import * as claim from './lib/claim.mjs'`。page 为已有登录页，docNo 传原单号。前序登录、票夹、验真、选票和建单沿用 SKILL.md 所列模块。以下函数均不做最终提交。

|任务|调用及核对|
|---|---|
|原单及遮罩|主表操作前运行 `assertDraft(page,docNo)`。仅对自己打开、没有待保存编辑的抽屉调用 `closeReadDrawer(page,dr)`。弹窗阻塞时先定位原因。|
|差旅类型、事由|`setTravelType(page,docNo,type)` 支持因公出差映射为公务出差。`setTravelPurpose(page,text)` 后暂存回读。|
|解析与核对|`parseClaimSection(page,docNo,'住宿')` 或 `'行程'` 仅触发，等数据稳定。重新解析可能覆盖手工内容。用 `readStayRows(page,docNo)` 逐票核对。|
|行程展示|`readItineraries(page,docNo,names)` 逐人查，自动关只读抽屉。将 `formatItineraries(results)` 内容发到聊天。查不到注明未核实。严禁以本地值填补系统读数。|
|报销事项|`chooseTicketCategory(page,docNo,票号,类别)` 后检查是否出现新增行程。|
|行程表单|form 为当前唯一的新增、修改、补充行程弹窗。用 `selectLinkedInvoice(page,form,票号)`、`selectCity(page,form,'出发地点'或'到达地点',省市区全路径)`、`selectTransport(page,form,方式,席别)`、`fillLegValues(form,{date,amount})`。确认前核对人员、票号、路线及分摊，保存后逐人重读，特别检查最后一人金额和同日先后。|
|补助|`removeSubsidy(page,docNo,name)` 按姓名删除单行并暂存回读。每次增改行程后复核是否自动恢复补助。|
|对公及对私|`getIssuers(page,docNo)` 会带出多家单位，核实收款人和账号，保留实际对公单位。个人金额扣除已对公部分。`readPayments(page,docNo)` 返回两表 lines 和 total。readClaimState 的 sum 仅对私。付款前后均核对差额。|
|替换附件|仅用户授权替换时调用 `replaceClaimAttachment(page,{docNo,oldFile,newFile})`。旧件填原文件名，新件填绝对路径。先上传暂存回读新件，再精确删除旧件，检查其他附件未变。异常时先 `readAttachments(page,docNo)`，不重复上传。|

## 对公账户只读核验

调用 `await claim.auditCorporateBank(page, docNo, invoiceFile)`，传已打开的报销单、完整 CL 单号和本批对应销方发票原件路径。用票号和开票单位定位，再按单位全称唯一匹配对公行。只读取主表，不触发获取开票单位、修改或暂存。

分别读取销方开户行、银行账号及系统同名列，按字符串保留前导零，允许全半角和空白规范化。禁止跨列拼接、尾号代替全号或以对公总额代替账户检查。ok 指严格一致，equivalent 指独立比较后仅存在允许的格式或别名差异或完全一致。详见[往来单位流程](09-corporate-payee.md)。均不代表银行已验证账户有效性。无销方信息、同名多行或表头不明确会抛错，按未通过处理。报告只显示脱敏结果，禁止输出完整账号。系统与发票不符时列明两列差异，等待核实，禁止自行迁移数字。

原单双表替换及需用户逐次确认的内部流转，见 [专用函数及确认规则](11-transfer.md)。普通办理、暂存、只读均不触发发送。
