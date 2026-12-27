<p align="center">
  <a href="assets/thimple-refund.png"><img src="https://gcore.jsdelivr.net/gh/carry18/thimple-refund@f13cc25ec98e7191e4952b6ccaca511ac952298d/assets/title.webp" width="680" alt="THimple Refund · 点击查看原图"></a>
</p>

# THimple Refund · 社会实践报销助手

把手头的票据交给 Agent，先看人员和行程，再决定是否上传、填单或流转。适用于清华大学社会实践报销。

**v1.13.0** · [下载 Skill 包](https://github.com/carry18/thimple-refund/releases/download/v1.13.0/thimple-refund-v1.13.0.zip) · [更新说明](https://github.com/carry18/thimple-refund/releases/tag/v1.13.0)

## 1. 让 Agent 安装

使用支持本地 Skills、能联网下载文件并执行终端命令的 Agent。复制下面这段话即可。

```text
请帮我安装 thimple-refund：
https://github.com/carry18/thimple-refund/tree/v1.13.0/skills/thimple-refund

请识别当前 Agent 和操作系统，只安装链接指向的 Skill 子目录。
优先使用你自己的安装工具和用户级 Skills 目录。若已有同名版本，保留配置，覆盖前问我。
请按需安装依赖，在 scripts 中运行 npm ci 和 npm run doctor。
确认本地预检可用，告诉我如何启用。不要登录、上传或索要密码。
```

看到“本地模式可用”就能试用。若 Agent 无法访问 GitHub，可把上方的 Skill 压缩包交给它安装。包内含脚本和模板，运行依赖仍需安装。

## 2. 直接交材料，先看识别结果

**不用改文件名、分文件夹或预先做名单。** 可以给一个 ZIP、一个混放的文件夹，或选中手头已有的票据和凭证。有名单、水单、订单截图或情况说明就一起给。材料不全也能开始。

```text
用 thimple-refund 预检这批材料。需要时解压到独立工作目录，保留原件。
先在对话里告诉我共识别出多少人、分别是谁，再按人列日期、路线、交通工具和金额。
最后列出缺件和无法确定的归属。只做本地检查，不联网、不上传。
```

例如，第一轮可以先核对这些信息（虚构示例）。

> 共识别出 2 人，甲同学、乙同学。未提供独立名单。<br>
> 甲同学｜12 月 1 日 北京 → 成都，飞机 800 元。成都 → 西昌，高铁 150 元。<br>
> 乙同学｜12 月 1 日 北京 → 成都，飞机 800 元。<br>
> 待确认｜乙同学是否也乘坐高铁？两人的返程是否在本单报销？

多支队材料混在一起时，告诉 Agent 已知的支队数量或日期。可先按行程时间归组，无法确定的材料单独列出，确认后再上传。

## 3. 按需要继续

可以直接复制其中一句。已有草稿时，提供原单号和上次工作目录，避免重复上传或建单。

| 我想做什么 | 发给 Agent 的话 |
|---|---|
| 先看表格 | 用已核实的明细生成 B 决算表和 C 报销表，未确定的资金来源留空。给我看合计和差异，不上传。 |
| 只上传票夹 | 人员和行程已确认。只上传本批缺少的票据和佐证，核对入库结果，不建单。 |
| 新建草稿 | 用已入库的票据准备差旅草稿。先问我缺少的填单信息，核对收款和附件后暂存，不提交。 |
| 只读查原单 | 核验原单〈单号〉，检查行程、住宿、补助、开户行、账号、附件和支付合计。列出差异，不修改原单。 |
| 中断后继续 | 读取上次进度，先核实网页上已完成的操作，再从断点继续。不要重传或重复建单。 |
| 替换附件并流转 | 先核对原单、新旧双表和接收人。只替换我指定的附件，流转前等我明确确认，流转后回读状态。 |

**第一次联网**需要 Chrome、图形桌面和学校系统访问权限。让 Agent 在本机打开账号配置文件，由本人填写并完成二次认证。凭据以明文保存在本机，请勿把密码、会话、票据或日志发到公开仓库。

**付款和流转**需要单独核对。C 表对私费用按类别归并到代表人名下，默认取已核实的下一级流转人，系统仍按实际支付计划打款。对公开户行和账号分别核验。首次新增往来单位保存前、单据流转前均需本人明确确认。常规流程停在提交前。

## 进一步了解

- [手动安装、账号配置和命令行](docs/advanced.md)
- [七阶段与断点续办](skills/thimple-refund/resources/knowledge/10-workflow.md) · [双表填写](skills/thimple-refund/resources/knowledge/ref-forms.md) · [往来单位](skills/thimple-refund/resources/knowledge/09-corporate-payee.md) · [附件与流转](skills/thimple-refund/resources/knowledge/11-transfer.md)
- [历史便携版说明](docs/portable-v1.6.1.md)
