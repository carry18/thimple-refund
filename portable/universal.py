"""Combine tested archives without duplicating the shared Skill, JS and OCR files."""
import hashlib,json,zipfile
from pathlib import Path

out=Path('dist-release')
version=json.loads(Path('skills/thimple-refund/scripts/package.json').read_text())['version']
prefix='thimple-refund/'
def package(kind):
    return out/f'thimple-refund-v{version}-{kind}.zip'
intro=r"""
## Universal 跨平台开箱即用版（推荐）

自动识别当前操作系统和架构。Apple 芯片 Mac 使用 `./run.command`，Windows x64 使用 `.\run.cmd`。其他平台请使用源码版。
从 Skill 根目录调用对应启动器。把以下说明中的 node 或 python3 替换为启动器，脚本名相对 scripts，材料与输出使用绝对路径。
不带参数自检，退出码 2 表示本地可用、联网条件未齐。需要登录时用启动器加 configure，由本人填写。无需安装全局依赖。
默认保留两个环境。仅在用户要求时运行启动器加 prune 预览。告知目标平台与可释放空间，明确确认后才运行 prune --confirm。
清理后仅供本机平台使用，要恢复跨平台分发请重新解压原始 ZIP。不得手动删除共用目录。

"""
manifest={'mac':{},'win':{}}
seen=set()
with zipfile.ZipFile(package('Universal'),'w',compression=zipfile.ZIP_DEFLATED,compresslevel=5) as dst:
    for key,label in [('mac','Mac-arm64'),('win','Windows-x64')]:
        with zipfile.ZipFile(package(label)) as src:
            for item in src.infolist():
                assert item.filename.startswith(prefix)
                rel=item.filename[len(prefix):]
                if rel in ('SKILL.md','使用说明.txt'):continue
                owned=rel.startswith(('runtime/','node_modules/@napi-rs/canvas-darwin-arm64/','node_modules/@napi-rs/canvas-win32-x64-msvc/'))
                if rel.startswith('runtime/'):rel='runtime/'+key+'/'+rel[8:]
                if rel in seen:
                    assert not owned
                    continue
                seen.add(rel)
                data=src.read(item)
                if owned:manifest[key][rel]=hashlib.sha256(data).hexdigest()
                item.filename=prefix+rel
                dst.writestr(item,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=5)
    assert {'run.cmd','run.command','runtime/mac/node','runtime/win/node.exe'}<=seen
    skill=Path('skills/thimple-refund/SKILL.md').read_text()
    assert '# 执行范围' in skill
    dst.writestr(prefix+'SKILL.md',skill.replace('# 执行范围',intro+'# 执行范围',1))
    dst.writestr(prefix+'使用说明.txt',intro+'网页操作另需 Chrome 和学校账号。')
    dst.writestr(prefix+'portable/universal.json',json.dumps(manifest,sort_keys=True))
