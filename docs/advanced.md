# v1.15.0 手动安装与命令行

[返回首页](../README.md) · 使用其他 Agent 时，请将以下安装路径替换为对应的用户级 Skills 目录。

## 解压后使用开箱即用版

推荐使用 Universal 跨平台开箱即用版。两种启动器会检测当前平台并调用匹配的内置运行环境。下面的命令从解压后的 `thimple-refund` 目录执行。请将示例路径换为自己的绝对路径，输出放在材料目录外。默认自检不会打开浏览器。

**Apple 芯片 Mac · 终端**

```bash
./run.command
./run.command brief.mjs local "$HOME/调研/材料" "$HOME/调研/核对"
```

**Windows x64 · PowerShell**

```powershell
.\run.cmd
.\run.cmd brief.mjs local "D:\调研\材料" "D:\调研\核对"
```

使用完整流程时，把下文的 `node workflow.mjs` 换成对应启动器加 `workflow.mjs`。配置登录时运行 `./run.command configure` 或 `.\run.cmd configure`，本人在本机编辑统一认证凭据，明文保存在用户主目录的 `.thimple-refund/.env`。不要把此文件放进材料目录。内置 PDF.js 和 Tesseract.js 负责本地识别，复杂版式、扫描件仍需人工核对。

### Universal 可选清理

| 系统 | 仅查看释放空间 | 确认后删除另一平台环境 |
|---|---|---|
| Apple 芯片 Mac | `./run.command prune` | `./run.command prune --confirm` |
| Windows x64 | `.\run.cmd prune` | `.\run.cmd prune --confirm` |

请先做本地自检。让 Agent 代为清理时，先看预览，明确同意后再执行。只处理另一平台的运行时和平台专用组件。请保留原始 ZIP 供以后重新分发。若检测到新增、修改的文件或链接而停止，请保留现场，勿强制删除。

更新时先保留批次目录和个人配置，再完整替换 Skill 目录。下面的开发环境安装步骤仅用于源码版。

## 源码版手动安装示例（macOS + Codex）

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
git clone --branch v1.15.0 --depth 1 https://github.com/carry18/thimple-refund.git "$tmp/repo" &&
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
python3 -m pip install openpyxl requests lxml
cd "$HOME/.codex/skills/thimple-refund/scripts" && npm run doctor
```

看到 **本地模式可用** 即可开始。未配置账号时浏览器模式会提示缺项。重新打开 Codex，新建对话，确认能找到 `thimple-refund`。若找不到，检查 `~/.codex/skills/thimple-refund/SKILL.md` 是否直接存在。

> 新终端需要重新激活虚拟环境。若 Codex 内找不到依赖，请让它在同一条终端命令中先执行上面的 `export PATH` 和 `source`，再运行自检和脚本。

## 需要联网时再配置账号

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

## 七阶段需要准备什么

1. **识别材料**。核对人员总览、逐段行程、票号和金额。
2. **投送票夹**。确认上传范围，核对验真及入库结果。
3. **定位单据**。新建提供下一级流转人姓名，必要时提供完整学号。续办提供原单号和本批票据依据。
4. **核对人员和行程**。确认重名、漏人、舱等和缺段原因。补人或重新解析需明确授权。
5. **补全差旅信息**。确认类型、事由、日期、师生人数、逐人住宿区县及补助。无补助也要明确。
6. **核对支付和附件**。说明垫付及对公、对私分配。对公按原发票分别核验开户行和账号。首次新增往来单位须在保存前确认。核对 B、C 两表版本和签字。
7. **整单核验**。遇到差异先停下。通过后暂存、刷新并复核字段与行程。**流程停在提交前**。如需流转，另行核对单号、接收人和附件，经本人明确确认后执行，再回读状态。

B 表按实际资金来源填列。C 表对私费用按类别归并，代表人默认取已核实的下一级流转人。对公项目单列，系统实际收款人和金额保持原支付计划。详见 [双表填写](../skills/thimple-refund/resources/knowledge/ref-forms.md)、[往来单位核验](../skills/thimple-refund/resources/knowledge/09-corporate-payee.md) 和 [附件替换与流转](../skills/thimple-refund/resources/knowledge/11-transfer.md)。

## 命令行与断点续办

使用 Codex 对话的用户可跳过本节。手动运行时，例如在“调研报销”目录下放一个名为“材料”的文件夹，在它旁边创建 `批次.json`，路径相对该文件解析。只使用自己核实的配置。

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

新建配置用 `nextPerson` 和可选的字符串 `nextId`。已有单据用 `docNo`，复用原 `out` 中的 `precheck.json` 或补充 `batch` 明细。C 表路径填 `form.file`，B 表路径填 `settlement.file`。其余字段按 [七阶段配置说明](../skills/thimple-refund/resources/knowledge/10-workflow.md) 逐步补齐。

退出码 `0` 表示到达指定范围，`2` 表示暂停或仍有待核实项，`1` 表示执行错误。中断后保留 `核对/workflow-state.json`，用同一配置查进度。若上传或建单超时，先到票夹或单据管理核实结果，找到原单后补入实际单号。不要删除断点、换目录重传或重复建单。

开发者可在新版 `scripts` 目录运行 `npm test` 做离线回归。学校要求以最新通知为准。
