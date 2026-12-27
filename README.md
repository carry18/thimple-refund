<p align="center">
  <a href="assets/thimple-refund.png"><img src="https://gcore.jsdelivr.net/gh/carry18/thimple-refund@f13cc25ec98e7191e4952b6ccaca511ac952298d/assets/title.webp" width="680" alt="THimple Refund · 点击查看原图"></a>
</p>

清华大学社会实践报销助手。先在本机识别票据，按人列出行程和缺件。核对后可以上传票夹、续办差旅草稿、生成 B 决算表和 C 报销表，并在暂存后回读核验。

## 1. 让 Agent 自动安装

[下载 v1.13.0 Skill 安装包](https://github.com/carry18/thimple-refund/releases/download/v1.13.0/thimple-refund-v1.13.0.zip) · [更新说明](https://github.com/carry18/thimple-refund/releases/tag/v1.13.0)

把下面整段复制到 Codex 或其他能联网、操作本机文件和终端的 Agent 中。无需手动下载仓库。

```text
请直接帮我安装 thimple-refund，使用这个新版 Skill 子目录：
https://github.com/carry18/thimple-refund/tree/main/skills/thimple-refund

在 Codex 中优先使用 $skill-installer，其他 Agent 请安装到自己的用户级 Skills 目录。
如果已有同名 Skill，先检查版本，保留配置和数据，覆盖前问我。
请按本机系统补齐依赖，在 scripts 目录运行 npm ci 和 npm run doctor。
确保新对话也能调用所需工具。只需验证本地预检可用，不登录、不上传、不索要密码。
最后告诉我安装结果、缺少的依赖，以及如何开始第一次预检。
```

看到 **本地模式可用** 后，新开对话，选中材料文件夹，按第 2 步试用。未配置账号时浏览器模式会提示缺项，不影响本地预检。

<details>
<summary>自动安装遇到问题？展开查看 macOS 手动安装步骤</summary>

以下以 macOS、Homebrew 和 Codex 默认目录为例。需要 Git、Node.js 22（含 npm）、Python 3、unzip。联网操作还需要 Chrome、图形桌面和学校报销系统访问权限。

先在终端安装缺少的工具。已有相应版本可跳过。中文扫描件识别需要 Tesseract 中文语言包。

```bash
brew install git node@22 python poppler tesseract tesseract-lang
export PATH="$(brew --prefix node@22)/bin:$PATH"
node -v
```

首次安装只复制新版子目录。若目标已存在，先将旧目录完整备份到 skills 之外，再安装。不要合并两个版本。

```bash
skill="$HOME/.codex/skills/thimple-refund"
tmp="$(mktemp -d)" &&
git clone --depth 1 https://github.com/carry18/thimple-refund.git "$tmp/repo" &&
mkdir -p "$HOME/.codex/skills" &&
mkdir "$skill" &&
cp -R "$tmp/repo/skills/thimple-refund/." "$skill/" &&
cd "$skill/scripts" &&
npm ci
```

安装 Python 依赖并检查环境。以下使用独立虚拟环境。

```bash
python3 -m venv "$HOME/.venvs/thimple-refund"
source "$HOME/.venvs/thimple-refund/bin/activate"
python3 -m pip install openpyxl requests
cd "$HOME/.codex/skills/thimple-refund/scripts" && npm run doctor
```

看到 **本地模式可用** 即可开始。未配置账号时浏览器模式会提示缺项。重新打开 Codex，新建对话，确认能找到 `thimple-refund`。若找不到，检查 `~/.codex/skills/thimple-refund/SKILL.md` 是否直接存在。

> 新终端需要重新激活虚拟环境。若 Codex 内找不到依赖，请让它在同一条终端命令中先执行上面的 `export PATH` 和 `source`，再运行自检和脚本。

</details>

## 2. 先试一次本地预检

每个支队用独立文件夹。解压后将原始发票 PDF、住宿水单、支付凭证和说明放进“材料”。有名单时建议放一份含“姓名”列的 Excel。批次配置和输出都放在材料目录外。

```text
调研报销/
├── 材料/
│   ├── 名单.xlsx
│   ├── 交通/
│   └── 住宿/
├── 批次.json       由助手创建
└── 核对/           保存本批结果和进度
```

在 Codex 中选中“调研报销”文件夹，发送下面这段话。无需先填 JSON。

> 使用 thimple-refund，只做本地预检，不联网、不上传。先列出材料中出现的所有人，标明与名单的差异。再按人列出日期、起终点、交通工具和金额，最后列缺票、行程不闭合和待确认事项。将进度保存在本批“核对”目录。

先核对集体票里是否有人漏列，再逐段看行程。例如“甲同学｜北京 → 成都（飞机）｜成都 → 西昌（高铁）”。缺返程票时说明实际安排和是否在本单报销。扫描件识别不清时对照原件，预检通过仍需学校系统验真。

## 3. 需要联网时再配置账号

可以让 Agent 打开安装目录下的 `scripts/.env` 供你在本机填写，文件不存在时从 `.env.example` 复制。请勿让 Agent 在对话中显示文件内容。

若使用 macOS 和 Codex 默认目录，也可在可信个人设备上手动操作。下列命令保留已有配置，用本地编辑器打开文件。

```bash
cd "$HOME/.codex/skills/thimple-refund/scripts" &&
cp -n .env.example .env &&
chmod 600 .env &&
open -e .env
```

在文件中填写统一认证账号 `INFO_USER` 和密码 `INFO_PASS`，保存后再运行 `npm run doctor`。验证码和二次认证由本人完成。自检只检测配置，登录是否成功以网页为准。

**配置为明文。** 不在聊天中发送密码，不把凭据、登录会话、票据、日志或进度提交到 GitHub。可用 `WSBX_ENV_FILE` 指向独立配置文件，`WSBX_STATE_DIR` 指定本地状态目录。升级时保留批次和个人配置，重新安装依赖并自检。

## 4. 按需要选择下一步

以下每行都是可单独发送的请求。已有单据优先提供真实 CL 单号和原批次目录。

| 目标 | 发给 Codex 的话 |
|---|---|
| 只上传票夹 | 人员和行程已确认。用 thimple-refund 只上传本批缺少的票据和佐证，回读入库结果，不建单。 |
| 生成双表预览 | 使用本批已核实明细生成 B 决算表和 C 报销表。资金来源待定的部分留空，给我看两表合计和差异，不上传。 |
| 只读查原单 | 用原批次核验单号〈填实际单号〉，检查逐人行程、住宿地点、补助、开户行、账号、附件和支付合计。列出无法核实的项目，不修改原单。 |
| 继续草稿 | 沿用原批次和单号，从断点继续。先列缺少的信息，确认后补全，暂存并刷新核验，不提交、不流转。 |
| 替换附件 | 先列出原单旧表和我指定的新 B、C 表，确认替换范围后只替换这两份并回读，保留其他附件。 |

### 七阶段需要准备什么

1. **识别材料**。核对人员总览、逐段行程、票号和金额。
2. **投送票夹**。确认上传范围，核对验真及入库结果。
3. **定位单据**。新建提供下一级流转人姓名，必要时提供完整学号。续办提供原单号和本批票据依据。
4. **核对人员和行程**。确认重名、漏人、舱等和缺段原因。补人或重新解析需明确授权。
5. **补全差旅信息**。确认类型、事由、日期、师生人数、逐人住宿区县及补助。无补助也要明确。
6. **核对支付和附件**。说明垫付及对公、对私分配。对公按原发票分别核验开户行和账号。首次新增往来单位须在保存前确认。核对 B、C 两表版本和签字。
7. **整单核验**。遇到差异先停下。通过后暂存、刷新并复核字段与行程。**流程停在提交前**。如需流转，另行核对单号、接收人和附件，经本人明确确认后执行，再回读状态。

B 表按实际资金来源填列。C 表对私费用按类别归并，代表人默认取已核实的下一级流转人。对公项目单列，系统实际收款人和金额保持原支付计划。详见 [双表填写](skills/thimple-refund/resources/knowledge/ref-forms.md)、[往来单位核验](skills/thimple-refund/resources/knowledge/09-corporate-payee.md) 和 [附件替换与流转](skills/thimple-refund/resources/knowledge/11-transfer.md)。

## 5. 命令行与断点续办

使用 Codex 对话的用户可跳过本节。手动运行时，在上面的“调研报销”目录创建 `批次.json`，路径相对该文件解析。只使用自己核实的配置。

```json
{"src":"材料","out":"核对"}
```

假设该目录在用户主目录下。在已配置依赖的终端执行本地识别和进度查询。

```bash
cd "$HOME/.codex/skills/thimple-refund/scripts" || exit
batch="$HOME/调研报销/批次.json"
node workflow.mjs "$batch"
node workflow.mjs "$batch" --status
```

下表列出可选参数，追加到 `node workflow.mjs "$batch"` 后使用。**不要依次执行整张表。**

| 参数 | 范围 |
|---|---|
| `--status` | 只看上次本地进度，不访问网页 |
| `--audit` | 联网只读核验已保存单据。需可定位的单号和本批核验依据。已流转单据可能只能核对快照可见项 |
| `--apply --shown --through 2` | 写入票夹。仅在已向用户展示人员和行程且获准上传后使用 |
| `--apply --through 3` | 续办至定位或创建单据，可能执行前面尚未完成的写入 |
| `--apply` | 授权范围覆盖全部剩余阶段时使用，最远至暂存回读 |

新建配置用 `nextPerson` 和可选的字符串 `nextId`。已有单据用 `docNo`，复用原 `out` 中的 `precheck.json` 或补充 `batch` 明细。C 表路径填 `form.file`，B 表路径填 `settlement.file`。其余字段按 [七阶段配置说明](skills/thimple-refund/resources/knowledge/10-workflow.md) 逐步补齐。

退出码 `0` 表示到达指定范围，`2` 表示暂停或仍有待核实项，`1` 表示执行错误。中断后保留 `核对/workflow-state.json`，用同一配置查进度。若上传或建单超时，先到票夹或单据管理核实结果，找到原单后补入实际单号。不要删除断点、换目录重传或重复建单。

开发者可在新版 `scripts` 目录运行 `npm test` 做离线回归。学校要求以最新通知为准。

---

## 旧便携版

以下仅适用于旧版发布包。其配置位置和构建命令与上文源码版不同。

### 安装

在 [Releases](https://github.com/carry18/thimple-refund/releases/tag/v1.6.1) 的 Assets 中任选一个包。GitHub 自动生成的 Source code 不含运行时。

| 设备 | 安装包 |
|---|---|
| 不确定平台或要跨平台分发 | [Universal](https://github.com/carry18/thimple-refund/releases/download/v1.6.1/thimple-refund-Universal.zip) |
| Windows 10/11 x64 | [Windows x64](https://github.com/carry18/thimple-refund/releases/download/v1.6.1/thimple-refund-Windows-x64.zip) |
| Apple 芯片 Mac | [Mac arm64](https://github.com/carry18/thimple-refund/releases/download/v1.6.1/thimple-refund-Mac-arm64.zip) |

1. 完整解压，保留整个 `thimple-refund` 文件夹。三个包只需安装一个。
2. 使用 Codex 时，Mac 放到 `~/.codex/skills/thimple-refund/`，Windows 放到 `%USERPROFILE%\.codex\skills\thimple-refund\`。确保该目录直接包含 `SKILL.md`、`engine`、`runtime` 和 `node_modules`，避免多套一层目录。
3. 重新打开客户端，在新对话中选取材料文件夹并点名使用 `thimple-refund`。无需双击启动脚本，也不用装 Node、Python 或 Playwright。客户端须支持本地 Skill、终端和文件操作。登录和上传需要图形桌面、Edge 或 Chrome 及学校系统的访问权限。发布包未签名，请在可信设备上按所在单位的安全要求使用。

### 浏览器与弹窗

Windows 和 Mac 均优先尝试 Chrome，启动失败时依次尝试 Edge 和本机可用的 Chromium。启动日志显示实际选用的浏览器。程序不会改变系统默认浏览器。

窗口大小改变时，报销系统的弹窗和抽屉会按可用空间调整位置与缩放，最小比例 67%，必要时允许滚动。只处理当前最上层可见窗口。遇到多个同名按钮、校验提示或无法安全关闭的窗口，会停止当前动作。请先检查该窗口和票夹记录，避免重复执行。

维护者可在已配置账号的安装目录用随包 Node 执行 `tests/dialog-live.mjs --live`（测试文件在源码仓库）。该测试访问真实票夹，需有一张可查看附件的票，仅打开和关闭窗口，不选择文件，不确认上传。

### 账号和隐私

- 首次检查自动创建个人配置。首次联网未配置时会弹出本机账号窗口，可取消并改为手动登录。验证码和二次认证由本人完成。
- **账号密码以明文保存在当前用户主目录的 `.thimple-refund/.env`**。仅在个人设备上保存，勿在聊天中发送密码。可说“使用 thimple-refund 更换账号”或“清除本机保存的报销账号”。删除 Skill 不会自动删除账号配置。
- 结果在用户主目录 `THimple-Results` 下按批次保存，可能包含实名、发票和票夹数据。禁止将这些文件、会话或原始材料提交到仓库。需要反馈问题时，只提供脱敏的错误信息。
- 中途断开先核对票夹和附件，避免重复上传。仅需继续已有单据时提供单号。

### 更新与瘦身

下载新版本，先把旧版移出 skills 目录备份，再放入新文件夹。新版使用主目录的配置，旧脚本目录内的 .env 不会自动迁移。若希望核验文件，可将下载包的 SHA-256 与 [SHA256.txt](https://github.com/carry18/thimple-refund/releases/download/v1.6.1/SHA256.txt) 对照。

通用包会自动选择本机运行时。如要释放空间，可说“使用 thimple-refund 检查本机平台，并清理另一平台运行时”。保留原始 ZIP，可随时重新安装。Windows 尚未在真机上验证。

### 维护者

旧便携版源码入口为 [SKILL.md](SKILL.md)，自动化流程在 [skill.mjs](skill.mjs)，登录与草稿会话在 [session.mjs](session.mjs)。在 Apple 芯片 Mac 上用 Python 3 和 npm 执行以下构建命令。构建时需要下载官方 Node 运行时和 npm 依赖，安装发布包的用户无需执行。

```sh
npm ci --ignore-scripts --force --no-audit --no-fund
python3 build.py
```

发布前检查 dist 目录的三个 ZIP 和校验文件。仅分发清理过的发布包，勿打包日常使用目录。项目为实践报销辅助工具，具体要求以校方最新通知为准。
