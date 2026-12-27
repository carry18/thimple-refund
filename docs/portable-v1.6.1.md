# THimple Refund v1.6.1 开箱即用版归档

[返回当前使用指南](../README.md)

## 安装

在 [Releases](https://github.com/carry18/thimple-refund/releases/tag/v1.6.1) 的 Assets 中任选一个包。GitHub 自动生成的 Source code 不含运行时。

| 设备 | 安装包 |
|---|---|
| 不确定平台或要跨平台分发 | [Universal](https://github.com/carry18/thimple-refund/releases/download/v1.6.1/thimple-refund-Universal.zip) |
| Windows 10/11 x64 | [Windows x64](https://github.com/carry18/thimple-refund/releases/download/v1.6.1/thimple-refund-Windows-x64.zip) |
| Apple 芯片 Mac | [Mac arm64](https://github.com/carry18/thimple-refund/releases/download/v1.6.1/thimple-refund-Mac-arm64.zip) |

1. 完整解压，保留整个 `thimple-refund` 文件夹。三个包只需安装一个。
2. 使用 Codex 时，Mac 放到 `~/.codex/skills/thimple-refund/`，Windows 放到 `%USERPROFILE%\.codex\skills\thimple-refund\`。确保该目录直接包含 `SKILL.md`、`engine`、`runtime` 和 `node_modules`，避免多套一层目录。
3. 重新打开客户端，在新对话中选取材料文件夹并点名使用 `thimple-refund`。无需双击启动脚本，也不用装 Node、Python 或 Playwright。客户端须支持本地 Skill、终端和文件操作。登录和上传需要图形桌面、Edge 或 Chrome 及学校系统的访问权限。发布包未签名，请在可信设备上按所在单位的安全要求使用。

## 浏览器与弹窗

Windows 和 Mac 均优先尝试 Chrome，启动失败时依次尝试 Edge 和本机可用的 Chromium。启动日志显示实际选用的浏览器。程序不会改变系统默认浏览器。

窗口大小改变时，报销系统的弹窗和抽屉会按可用空间调整位置与缩放，最小比例 67%，必要时允许滚动。只处理当前最上层可见窗口。遇到多个同名按钮、校验提示或无法安全关闭的窗口，会停止当前动作。请先检查该窗口和票夹记录，避免重复执行。

维护者可在已配置账号的安装目录用随包 Node 执行 `tests/dialog-live.mjs --live`（测试文件在源码仓库）。该测试访问真实票夹，需有一张可查看附件的票，仅打开和关闭窗口，不选择文件，不确认上传。

## 账号和隐私

- 首次检查自动创建个人配置。首次联网未配置时会弹出本机账号窗口，可取消并改为手动登录。验证码和二次认证由本人完成。
- **账号密码以明文保存在当前用户主目录的 `.thimple-refund/.env`**。仅在个人设备上保存，勿在聊天中发送密码。可说“使用 thimple-refund 更换账号”或“清除本机保存的报销账号”。删除 Skill 不会自动删除账号配置。
- 结果在用户主目录 `THimple-Results` 下按批次保存，可能包含实名、发票和票夹数据。禁止将这些文件、会话或原始材料提交到仓库。需要反馈问题时，只提供脱敏的错误信息。
- 中途断开先核对票夹和附件，避免重复上传。仅需继续已有单据时提供单号。

## 更新与瘦身

下载新版本，先把旧版移出 skills 目录备份，再放入新文件夹。新版使用主目录的配置，旧脚本目录内的 .env 不会自动迁移。若希望核验文件，可将下载包的 SHA-256 与 [SHA256.txt](https://github.com/carry18/thimple-refund/releases/download/v1.6.1/SHA256.txt) 对照。

通用包会自动选择本机运行时。如要释放空间，可说“使用 thimple-refund 检查本机平台，并清理另一平台运行时”。保留原始 ZIP，可随时重新安装。Windows 尚未在真机上验证。

## 维护者

旧开箱即用版源码入口为 [SKILL.md](../SKILL.md)，自动化流程在 [skill.mjs](../skill.mjs)，登录与草稿会话在 [session.mjs](../session.mjs)。在 Apple 芯片 Mac 上用 Python 3 和 npm 执行以下构建命令。构建时需要下载官方 Node 运行时和 npm 依赖，安装发布包的用户无需执行。

```sh
npm ci --ignore-scripts --force --no-audit --no-fund
python3 build.py
```

发布前检查 dist 目录的三个 ZIP 和校验文件。仅分发清理过的发布包，勿打包日常使用目录。项目为实践报销辅助工具，具体要求以校方最新通知为准。
