<p align="center">
  <a href="assets/thimple-refund.png"><img src="https://gcore.jsdelivr.net/gh/carry18/thimple-refund@f13cc25ec98e7191e4952b6ccaca511ac952298d/assets/title.webp" width="680" alt="THimple Refund · 点击查看原图"></a>
</p>

# THimple Refund · 社会实践报销助手

把手头的票据交给 Agent，先看人员和行程，再决定是否上传、填单或流转。适用于清华大学社会实践报销。

## 1. 一键安装

**推荐 Universal 跨平台开箱即用版**，同一个 ZIP 可分发给 Apple 芯片 Mac 和 Windows x64 用户。

把下面整段复制给支持本地 Skills、能联网并操作本机文件和终端的 Agent。它会自动选包，无需手动下载。

```text
请帮我安装 thimple-refund。自动识别系统和处理器架构，从
https://github.com/carry18/thimple-refund/releases/latest
优先下载 Universal 跨平台开箱即用版（-Universal.zip），核对 SHA256.txt，完整解压到当前 Agent 的用户级 Skills 目录。
Mac 用 ./run.command，Windows 用 .\run.cmd。默认保留两个环境，做本地自检，不安装全局依赖，不登录、不上传。
已有同名版本时先问我，保留配置和进度。若设备不是 Apple 芯片 Mac 或 Windows x64，请说明源码版所需的环境。
```

自检显示“本地模式可用”后，新开对话即可试用。退出码 2 表示本地可用、联网条件尚未齐备。

**同一版本的报销功能相同，区别在于运行环境。** 开箱即用版已内置依赖，源码版需要另行配置。两者都是供 Agent 调用的 Skill，不能当作独立桌面应用使用。

已知只在一种设备上使用时，可下载对应的单平台包以节省空间。Intel Mac、Windows ARM 和 Linux 不在 Universal 支持范围内。

开箱即用版内置 Node.js、Python、Playwright、PDF 工具、中英文 OCR 和 Excel 依赖。本地预检和制表无需登录。**网页操作仍需本机 Google Chrome、学校系统访问权限和本人账号。**

**可选清理** · 启动器自动识别本机环境，默认保留另一平台。仅在确定不再跨平台使用时，Mac 运行 `./run.command prune`，Windows 运行 `.\run.cmd prune` 查看目标和占用空间。预览不会删除文件。确认后在同一命令末尾加 ` --confirm` 才会清理另一平台环境。清理后仅供当前平台使用，重新解压原始 ZIP 可恢复。

<details>
<summary>手动下载与版本选择</summary>

在[最新发布页](https://github.com/carry18/thimple-refund/releases/latest)展开 Assets，按设备选择一个 ZIP。

| 版本 | 适用设备 | 下载文件与启动方式 |
|---|---|---|
| **Universal 跨平台开箱即用版（推荐）** | Apple 芯片 Mac 和 Windows x64，适合统一分发 | `-Universal.zip`，按系统使用下方对应启动器 |
| Mac 开箱即用版 | Apple 芯片 Mac（M 系列） | `-Mac-arm64.zip`，运行 `./run.command` |
| Windows 开箱即用版 | Windows 10/11，Intel 或 AMD 64 位 | `-Windows-x64.zip`，运行 `.\run.cmd` |
| 源码版 | 开发者、Intel Mac、Linux 等其他平台 | `thimple-refund-版本号.zip`，需自行配置依赖 |

完整解压后保留整个目录，确保 `SKILL.md` 与启动器同层。开箱即用版未做开发者签名，请核对发布来源和校验值。GitHub 自动生成的 Source code 包含整个仓库。详见[手动配置](docs/advanced.md)。

</details>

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

**第一次联网**需要 Chrome、图形桌面和学校系统访问权限。让 Agent 用启动器加 `configure` 打开本机的 `~/.thimple-refund/.env`，由本人填写并完成二次认证。凭据以明文保存在本机，请勿把密码、会话、票据或日志发到公开仓库。

**付款和流转**需要单独核对。C 表对私费用按类别归并到代表人名下，默认取已核实的下一级流转人，系统仍按实际支付计划打款。对公开户行和账号分别核验。首次新增往来单位保存前、单据流转前均需本人明确确认。常规流程停在提交前。

## 进一步了解

- [手动安装、账号配置和命令行](docs/advanced.md)
- [七阶段与断点续办](skills/thimple-refund/resources/knowledge/10-workflow.md) · [双表填写](skills/thimple-refund/resources/knowledge/ref-forms.md) · [往来单位](skills/thimple-refund/resources/knowledge/09-corporate-payee.md) · [附件与流转](skills/thimple-refund/resources/knowledge/11-transfer.md)
- [历史版本说明（v1.6.1）](docs/portable-v1.6.1.md)
