# 发布新版 Skill

首次配置之后，无需手动打包。先更新 `skills/thimple-refund/scripts/package.json` 和 `package-lock.json` 的版本，并同步 `skills/thimple-refund/SKILL.md` 中的 version，检查 Skill 说明及测试，提交并推送到 main。例如在仓库根目录准备 1.15.1 版本时运行以下命令。

```bash
(cd skills/thimple-refund/scripts && npm version 1.15.1 --no-git-tag-version)
git add skills/thimple-refund/SKILL.md skills/thimple-refund/scripts/package{,-lock}.json
git commit -m "准备发布 v1.15.1"
git push origin main
```

确认当前提交是要发布的版本后，在仓库根目录推送一个新标签。

```bash
tag="v$(node -p "require('./skills/thimple-refund/scripts/package.json').version")"
git tag -a "$tag" -m "THimple Refund $tag"
git push origin "$tag"
```

[Release Skill](https://github.com/carry18/thimple-refund/actions/workflows/release.yml) 仅在新建并推送形如 `v1.15.1` 的正式版本标签时发布。版本必须与 package.json 一致。仅推送分支、预发布标签或手动运行均不会发布。

源码包只打包该提交下的 `skills/thimple-refund`，检查模板与常见本机状态文件，在解压目录运行离线测试。通过后创建 [GitHub Release](https://github.com/carry18/thimple-refund/releases)，附带版本化 ZIP、SHA256.txt 和自动生成的更新说明。无需配置个人令牌。

在 Actions 中点 **Run workflow** 可先试打包，结果保留 7 天。网络问题可重跑原标签的失败任务。需要修改代码时请用新的补丁版本，避免移动已发布标签。

开箱即用版额外在 Apple 芯片 Mac 和 Windows x64 上分别构建，复用仓库根目录锁定的 PDF、OCR 和 Playwright 依赖。两个原生任务均需通过解压后的离线测试。将两个平台的构建结果合并为默认推荐的 Universal 包，共用业务代码、识别资源和模板。两个系统都须通过 Universal 解压测试、清理保护测试和清理后复测。发布时上传四个 ZIP 和一份 SHA256.txt。

自动发布说明在 `.github/workflows/release.yml` 的 `RELEASE_NOTES` 中维护，包含一键安装提示词、平台选择和环境要求。**同一版本的报销功能相同，区别在于运行环境。** 开箱即用版已内置依赖，源码版需要另行配置。两者都是供 Agent 调用的 Skill，不能当作独立桌面应用使用。
