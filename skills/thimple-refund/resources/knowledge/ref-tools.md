以下路径除 Markdown 链接外均相对技能根目录。案例仅供参考，以本批材料与当前 SKILL.md 为准。

## 页面改版应对（自检与自适应）

页面定位与判定原文**全部外置**在 `scripts/selectors.json`，脚本只引用条目 id。三层机制：

1. **运行前自检**：`pipeline` 打开浏览器后先逐项验证关键定位（票夹表、上传弹窗、确定按钮、明细抽屉），写操作的定位失效时**在上传前终止**，避免误操作；`PROBE=0` 可跳过。也可独立运行 `node probe.mjs`（退出码 0 全绿 / 2 有自愈 / 3 有失效），报告写 `输出/probe-report.json` 并与上次基线对比。自检会打开一次「文件上传识别」弹窗（不选文件、不提交）；本站 Esc 关不掉该弹窗，`probe` 会自动 `page.reload()` 票夹页清遮罩（登录态仍在）再继续抽屉自检。实测 2026-12-23 陕西：只开着弹窗卡住，reload 后上传照常。
2. **选择器自愈**：每个定位带 fallback 链（角色/文本 → CSS → 结构锚点）。首选失效、备选命中时自动采用并**写回 selectors.json**，记录到 `输出/selector-changelog.jsonl`（可审计可回滚，`WSBX_NO_HEAL=1` 关闭）。写操作（确定/保存/文件框/删除）采用非首选定位前必须通过**语义门**（祖先元素须含"上传/发票号"等特征），验证不过则降级报错，宁缺毋错。
3. **agent 在环适配**：probe 全链失效时，把 `输出/probe-report.json` + 页面快照（accessibility tree 或截图）交给 agent，找出等价元素更新 selectors.json，重跑 `node probe.mjs` 验证——页面改版适配从"改代码发新版"变成"一次对话解决"。验真结论出现未知原文时记入 `输出/unmatched-patterns.jsonl`，**不自动归类**，由人工/agent 归位到 selectors.json 的 verdict.* 条目。

离线回归：`npm test`（不联网不登录）校验 selectors.json 完整性、写操作语义门、五类验真判定分类；`node probe.mjs --save-fixtures` 全绿时可存页面夹具供离线测试（含票面信息，勿随包分发）。

## 环境自检

`node doctor.mjs`（或 `npm run doctor`）：逐项探测 Node / python3+openpyxl / poppler / tesseract / playwright / 系统 Chrome / .env 凭据，缺项给出对应平台的安装命令，并输出两档就绪结论（本地模式 / 浏览器模式）。退出码 0 全可用 / 2 仅本地 / 3 不可用。`CHECK=1 bash run.sh …` 会在主流程前自动跑一遍。

## 脚本

`scripts/`（含 `scripts/lib/`）是可直接运行的工具链（Node ≥18 + Python 3 + poppler/tesseract）。

```bash
cd <技能目录>/scripts
npm install                 # 仅 playwright；浏览器用系统 Chrome，不额外下载
cp .env.example .env        # 填 INFO_USER / INFO_PASS，chmod 600，勿随包分发
```

| 命令 | 作用 |
| --- | --- |
| `bash run.sh <材料目录> [天数] [老师数] [学生数]` | 主流程：**识别 → 按人归类 → 页面自检 → 每人一次性上传 → 同会话投送 → 核对 → 最终核对状态** |
| `SAMPLE=2 bash run.sh …` | 只抽查 2 张核对（调试/测试用；默认全查） |
| `AUTO_FILL=0 bash run.sh …` | 关闭核对后的自动补录 |
| `DRY=1 bash run.sh …` | 只做识别与分组，不打开浏览器 |
| `PROBE=0 bash run.sh …` | 跳过浏览器内页面结构自检（默认开启，失效即在上传前停止） |
| `node doctor.mjs` | 环境依赖自检：缺什么、怎么装、两档就绪结论 |
| `node prewarm-ocr.mjs <材料目录> [--workers 4] [--force]` | 并行 OCR 预热：首次无缓存时把 31 份材料拆给 4 个 worker 提取文本 → `输出/.extract-cache.json`（key=绝对路径+大小+mtimeMs，与 `lib/cache.mjs` 一致）。`run.sh` 自动调用；直接跑 `pipeline.mjs` 时先手动跑一次 |
| `node probe.mjs [--save-fixtures]` | 页面结构自检：逐项验证 selectors.json 定位，报告 + 基线对比 |
| `npm test` | 离线测试：selectors.json 完整性、语义门、五类验真判定分类 |
| `bash run-legacy.sh …` | 逐步骤模式（清单/预检/上传/核对/梳理/投送），排查问题用 |
| `node precheck.mjs <文件或清单.txt>` | 上传前预检：页数、发票号码个数、抬头税号 → `precheck.json` |
| `node upload-invoice.mjs <file.pdf>` | 单张上传，等验真终态并给出四类判定 |
| `node upload-batch.mjs <清单.txt> [--headed] [--wait 12000]` | 单会话批量：登录一次、已在票夹的跳过（断点续传）、逐张记录判定 |
| `node check-invoice.mjs <file.pdf> [--fill]` | 入库核对：PDF vs 系统明细；住宿票可 `--fill` 回填空字段 |
| `node scan-invoices.mjs` | 盘点票夹：JSON/CSV/待补材料，含新增对比 |
| `node organize.mjs <材料目录> --roster 名单.xlsx` | 佐证材料梳理与归属判定 → 投送清单.csv |
| `node dispatch.mjs 投送清单.csv [--dry-run]` | 按清单把附件投送到发票（自动匹配上传区名称） |
| `python3 fare_check.py invoices.json [--days 7]` | 超席别比价：一等座及以上车票给应报上限与核减额 → `fare-check.json`。取价三级：同批次同行程二等座票 → 12306 实时查价（需 `pip3 install requests`）→ 离线参照价表 |

依赖自动探测：`run.sh` 启动时先找 playwright（本目录、上级、自用版、Codex/Claude 技能目录），找到就软链复用，
找不到就**跳过上传与盘点**、只跑本地步骤，并提示安装方式；也可用 `WSBX_PLAYWRIGHT_DIR` 指定位置。

只跑本地步骤（无浏览器、无需 playwright）：`pipeline.mjs` 的识别与归类、`organize.mjs`、`make_budget.py` 仅依赖
`pdftotext`/`tesseract`/`openpyxl`；上传/投送/核对需要 playwright 与 `.env`，缺 playwright 时 `run.sh` 自动降级为 `DRY=1`。

依赖缺失时的定位：`node precheck.mjs` 会直接报出缺哪个命令及安装方式（poppler / tesseract / unzip）。
运行产物（`auth.json`、`invoices.json`、`upload-batch.json`、`probe-report.json`、`selector-changelog.jsonl`、`unmatched-patterns.jsonl`、`tmp/`、`fixtures/`）只落在本机，不要打进提交包。

**首次 OCR 提速（v1.4.9）**：`WSBX_OCR` 在 `run.sh` 里默认 `tesseract`；设 `auto` 时 tesseract 读数弱（无金额/日期格式）会升级 PaddleOCR，每份文件起一次 Python+模型、可等数十秒。首次没有 `.extract-cache.json` 时 `run.sh` 会自动跑 `prewarm-ocr.mjs --workers 4`（4 路并行，`PREWARM=0` 关闭，`PREWARM_WORKERS=N` 调整）：按文件大小轮转分给 4 个 worker，31 份材料约 84 秒（最慢的 4.8MB `证明.pdf` 约 84 秒）；合并后的缓存让 `pipeline.mjs --dry-run` 从几分钟降到约 1 秒。缓存按路径+大小+mtime 失效，改材料自动重算。直接跑 `pipeline.mjs`（不经 `run.sh`）时先 `node prewarm-ocr.mjs <材料目录> --workers 4`。


## 无浏览器模式（梳理）

上传、验真、核对必须用浏览器；**材料梳理完全本地**，可在不联网、不登录的环境直接调用：

```bash
cd <技能目录>/scripts
# 1) 材料梳理：乱序文件 → 归属与分类（需要一份票夹快照做"字典"）
node organize.mjs <材料目录> --invoices sample/invoices.sample.json --out 投送清单.csv
```

要点：
- `--invoices` 指向票夹快照（`invoices.json`）。**没有快照也能跑**，但只能靠文件名/日期/姓名匹配，金额核对能力下降；快照可由 `scan-invoices.mjs`（需浏览器）或平台导出获得。
- 没有 `--roster` 时：名单从发票内容自动重建，并产出 `支队归组.json`（日期簇 → 支队 → 人 → 发票 → 材料）。
- `sample/invoices.sample.json` 是脱敏示例，可直接用来试跑，含住宿、铁路、机票、保险、场地五类。
- 本地依赖：`pdftotext`/`pdfinfo`（poppler）、`tesseract`（中文包）、`python3 + openpyxl`；缺哪个会在日志里点名并给安装命令。

## 凭据与安全

- 包内不含任何账号、密码、会话文件；运行前由使用者自行创建 `.env`（`INFO_USER` / `INFO_PASS`），权限 600，不随包分发。
- 只处理使用者指定的票据目录，不遍历其他路径；临时渲染文件放在项目内 `tmp/`。

## 参考文件

`resources/knowledge/` 下 7 份判定依据（ASCII 文件名，便于跨平台解压）：

| 文件 | 用途 |
| --- | --- |
| `01-funding-rules.md` | 经费管理细则：报销范围、上限、审批 |
| `02-undergrad-practice-standard.md` | 教学实习实践开支标准 |
| `03-reimbursement-requirements.md` | 报销实务要求：材料清单、票据规范 |
| `04-system-operation-guide.md` | 差旅报销系统操作路径 |
| `05-invoice-glossary.md` | 票据名词（发票/行程单/水单区别） |
| `06-invoice-checklist-judgment.md` | 清单信息判定路径：证据层级、自洽检查、矛盾裁决三档、系统 OCR 错误模式 |
| `07-reimbursement-form-map.md` | **境内差旅报销单 /wsyy/gnclfbx 字段地图**：10 个 fq-label 字段、4 张明细表表头、按钮 title、Element UI 定位坑（表头/表体、误用 `.el-select`、快速删除丢状态…） |

`resources/rules/practice/` 是**按实践类型**抽出的口径库（寒暑假国内 / 学期中 / 国情 / 海外），字段带 `已确认 / 待确认` 状态标记，来自 2026-12-11 与实践部负责人的对齐会议及后续口径补充；索引与维护流程见 `resources/rules/index.md`。判断"该不该报、按哪档补助"时先查对应类型 JSON。

## 交付物

| 产物 | 内容 |
| --- | --- |
| 上传结果 | 每张票的判定（通过/被占用/税号错/次数超限/解析失败）+ 系统原文 + 单据号 |
| 核对报告 | 关键字段一致性与差异清单 |
| 本地核对名单 | `本地核对名单.md` + `.csv`（`node make-check-list.mjs --out <输出目录>`）：逐票票号/票种/金额/上传判定/首轮/重核/展示类告警 |
| 名单底稿 | `全量名单.json`（统计表 8 人含学号）与 `支付计划.json`（按人应得金额）——填报销单前先产出 |


## 固定动作函数库（Agent 在环的分工）

网页操作先查下表及 [报销单动作说明](08-claim-actions.md)。统一从 scripts/lib/claim.mjs 调用报销单函数。遇到新页面结构先只读核实，再将可复用动作封装进对应模块并测试。不要反复临时拼点击序列。禁止绕过遮罩操作。

**Agent 负责**：先问清楚（名单/类型/流转人/代付）、判断、对齐全量名单与支付计划、对不上就停下来问。
**固定、可重复的动作 → 全部固化成函数**，不要每次临场手点（模型记得的 selector 会错，函数有断言）。

| 函数（`scripts/lib/`） | 作用 / 断言 |
|---|---|
| `wallet-selection.selectWalletBatch(page, batch, {apply:true})` | 票夹跨页只勾本批票；票号+金额匹配；缺票/重号/金额不符→停；回读一致才算 |
| `claim-jump.jumpToReimburse(page,{invoiceNos, reportType, nextPerson})` | 跳转弹窗：弹窗票号集合==本批 → 报销类型 → 下一级流转人 → 点跳转报销 |
| `claim.openClaim(page, docNo)` | 单据管理 → 业务编号行「修改」→ 等加载 |
| `claim.readClaimState(page)` | 只读快照：amount / diff / 各表行数（tickets/itinerary/hotel/subsidy/case/attachment/payment）+ paymentRows |
| `claim.setTravelPurpose(page, text)` | 差旅事由 = 实践名称 |
| `claim.clearSubsidy(page)` | 删一行→暂存→reload 回读 → 直到 0（禁止快速连删） |
| `await claim.searchTraveler(page, {name, sid})` | 单独查校内人员，sid 可省略。返回 status、count、脱敏 candidates、queryMs 和 totalMs，自动关窗，无勾选、无暂存 |
| `await claim.ensureClaimReady(page)` | 主表写操作前检查遮罩。新增行程后可能自动打开行程详情，先检查当前人员和未保存内容。仅关闭本次打开且未编辑的抽屉，等待遮罩消失。不得绕过遮罩点击底层按钮 |
| `claim.reconcileTravelers(page, {docNo, roster})` | 全量比对、校内检索、逐人补录、暂存回读，返回 ok、actual、missing、extra、events |
| `claim.setItineraryReason(page, name, text)` | 行程行「行程&说明」→ textarea[0]（行程不闭合）→ 确定 |
| `claim.clickGetSchoolTravelers(page)` | 支付信息「获取校内出差人」 |
| `claim.setPaymentAmounts(page, plan)` | 按「姓名+脱敏学号+金额」断言并填；找不到/多命中/金额不符 → throw（**禁止 nth(-1)**） |
| `claim.uploadClaimAttachments(page, files)` | 非合同附件 → 上传附件 → 电脑上传（4 个区，第4个=其他）→ 确定 |
| `claim.saveAndReload(page)` | 暂存 → reload → 等加载（改完必做） |
| `upload-status.mjs` / `e2e.mjs` | 上传后状态固定模板 / local→upload→status 串联入口 |

**坑**：在常驻 session 进程里 `await import(...)` 会被 ESM 缓存（改了 lib 不生效）→ 加 `?v=${Date.now()}` 或重启 session。
**禁区**：函数库不含「提交」；「下一级流转人」在跳转报销弹窗照选（流程的一部分）。最终提交必须由人点。

