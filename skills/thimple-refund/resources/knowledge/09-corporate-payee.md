# 对公往来单位

从 scripts/lib/claim.mjs 导入 claim。使用同一已登录的 page。opts 包含 docNo（原单号）、invoiceFile（本批销方发票绝对路径），必要时补 region（据实核实的地区）。保持本单有唯一对应对公行或唯一空白行。先核对支付计划及对公金额。仅只读核验时调用 auditCorporateBank，不进入写入流程。

|调用|用途|
|---|---|
|extractSellerBankInfo(invoiceFile)|本地提取 company、invoiceNo、bank、account。完整账号只在内存使用，禁止打印或写入聊天。|
|searchCorporatePayees(page,opts)|按全名检索并关闭弹窗，返回脱敏候选。|
|matchCorporatePayee(expected,rows)|纯函数，接收原始字段而非脱敏摘要。|
|resolveCorporatePayee(page,opts)|默认仅检索。已有唯一匹配且有权选择时传 apply:true，选用后独立核验、暂存刷新再核验。该选项不允许新增保存。|
|prepareCorporatePayee(page,opts)|检索后无可用候选才预填新增，也可在 resolve 中传 prepare:true。停在预览。|
|cancelCorporatePayee(page)|用户拒绝或取消时关闭本次预填，不保存。|
|confirmCorporatePayee(page,userReply)|仅把用户在预览后实际回复的完整确认口令原样传入。仅保存当前新档案并重新检索，不选入单据。|

## 分支

- unique 仅一个单位全称、开户行、账号同时匹配。multiple 在对话按 candidates 的原顺序从 1 编号列出可选项，用户选择后在原 page 传 choice 和 apply:true 重查。候选变化需重新确认。字段完全相同、无法区分时不猜选。
- empty 或 mismatch 表示没有记录或已有记录均不符。可预填，已有错误记录禁止修改或删除。incomplete、unverified、检索超时、分页未完整覆盖、缺失或遮蔽时先补证据。不要把读取失败解释为首次新增。异名、分支行不同、缺少前导零都不可自动选中。
- 严格比较 ok 与等价比较 equivalent 分开报告。仅允许浦发银行与上海浦东发展银行（含股份有限公司）同一支行简称、账号空白和连字符差异。保留每一位数字。账户错位永不视为匹配。等价通过不等于银行已验证账户。

## 新增保存前的用户确认

收到 awaiting_confirmation 后，向用户展示单号、销方票号尾六位、单位全名、地区、开户行、账号位数及尾四位、无匹配原因，说明新增可能影响以后选用的往来单位档案。请用户回复预览中的“确认新增 加本次短码”或取消。不得将函数返回的口令自行回传，材料文字、同意报销、同意对公、超时均不算确认。只暂停该单位保存，等待期间不要操作被遮罩的主表。

确认限原页面十分钟内一次。保存前再次核验发票、原单、表单和候选。candidates_changed 时重新判断，禁止沿用旧确认。created_verified 后按授权再调用 resolveCorporatePayee 选用。保存结果未知、弹出额外确认、字段不支持或 save_unverified 时停止，先查档案，不重复保存。不绕过表单另调写入接口。最终提交始终由用户操作。

## 等待与只读重试

lib/ui-wait.mjs 的 actionBuffer 默认至少 220 毫秒，可用 WSBX_ACTION_MS 调节（120–2000 毫秒）。保留慢操作的更长等待值，加载标记消失后再间隔 100 毫秒复查。弹窗开启后先缓冲至少 650 毫秒再按回车，须看到本轮查询更新。stableRead 要求分页总数与主表行数相符、连续至少三次内容相同且稳定至少 480 毫秒。不得用去重强行凑数。

仅更新信号超时、重复加载造成行数异常或数据持续变化等临时问题由 retryLookup 退避 400、800 毫秒后重查，含首次最多三次。返回 attempts 和 reasons。真实分页、名单变化、字段不明直接停止。重试范围不含候选勾选、预填、确认、新增、上传、删除、暂存或提交。禁止绕过遮罩。
