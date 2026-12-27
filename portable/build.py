"""Build one native standalone Skill from a clean checkout."""
from pathlib import Path
import hashlib,json,os,platform,shutil,subprocess as sp,sys,tempfile,zipfile
import pbs_installer
from reportlab.pdfgen.canvas import Canvas

win=sys.platform=='win32'
target='Windows-x64' if win else 'Mac-arm64'
assert (win and platform.machine().lower() in ('amd64','x86_64')) or (sys.platform=='darwin' and platform.machine()=='arm64')
src=Path('skills/thimple-refund')
tag='v'+json.loads((src/'scripts/package.json').read_text())['version']
if os.getenv('GITHUB_REF_TYPE')=='tag': assert os.environ['GITHUB_REF_NAME']==tag
out=Path('dist-release').resolve()
out.mkdir(exist_ok=True)
archive=out/f'thimple-refund-{tag}-{target}.zip'
root=Path(tempfile.mkdtemp())/'thimple-refund'
def cp(path,dest):
    dest.parent.mkdir(parents=True,exist_ok=True)
    shutil.copy2(path,dest)
def run(*cmd,**kw):sp.run(cmd,check=True,**kw)
for f in sp.check_output(['git','ls-files','-z',str(src)]).decode().split('\0'):
    if f:
        assert Path(f).name not in ('.env','auth.json','workflow-state.json')
        cp(f,root/Path(f).relative_to(src))
for name in ('bridge.mjs','convert.mjs','portable/start.mjs','portable/smoke.mjs'):
    cp(name,root/'portable'/Path(name).name)
launcher='run.cmd' if win else 'run.command'
cp('portable/'+launcher,root/launcher)
(root/launcher).chmod(0o755)
skill=root/'SKILL.md'
intro=f"""
## 已配置的便携环境 · {target}

解压后直接使用，勿安装全局依赖。以下所有命令从 Skill 根目录执行，材料和输出使用绝对路径。
把文中 node 脚本名、python3 脚本名统一换成 `{'.'+chr(92) if win else './'}{launcher} 脚本名`，脚本名相对 scripts 目录。
例如 `{'.'+chr(92) if win else './'}{launcher} brief.mjs local "材料绝对路径" "输出绝对路径"`。
不带参数运行自检，退出码 2 表示本地可用、联网条件未齐。账号配置用启动器加 configure，由本人填写。
需要直接运行模块时用 runtime 里的 node，使用脚本目录作为工作目录。请勿执行 npm ci、pip install 或覆盖内置依赖。

"""
skill.write_text(skill.read_text(encoding='utf8').replace('# 执行范围',intro+'# 执行范围',1),encoding='utf8')
(root/'使用说明.txt').write_text(intro+'\n联网需 Google Chrome、学校网络访问权限和本人账号。仅本地预检无需登录。\n',encoding='utf8')
runtime=root/'runtime'
node=Path(shutil.which('node')).resolve()
cp(node,runtime/node.name)
license_path=next(p/'LICENSE' for p in [node.parent,node.parent.parent] if (p/'LICENSE').exists())
cp(license_path,runtime/'NODE-LICENSE')
py=runtime/'python'
pbs_installer.install('3.12',py)
python=py/('python.exe' if win else 'bin/python3.12')
run(python,'-m','pip','install','--only-binary=:all:','--no-compile','openpyxl==3.1.5','requests','lxml')
if win:cp(python,py/'python3.exe')
else:
    # ZIP readers need a real executable, not a symlink to the build machine.
    (py/'bin/python3').unlink(missing_ok=True)
    cp(python,py/'bin/python3')
for mod in ('chi_sim','eng'):
    f=mod+'.traineddata.gz'
    cp(Path('node_modules/@tesseract.js-data')/mod/'4.0.0_best_int'/f,root/'portable/lang'/f)
for f in Path('node_modules').rglob('*'):
    if not f.is_file() or f.is_symlink() or '.bin' in f.parts:continue
    rel=f.as_posix()
    if '/@napi-rs/canvas-' in rel and ('canvas-win32-x64-msvc/' if win else 'canvas-darwin-arm64/') not in rel:continue
    if '@tesseract.js-data/' in rel and f.suffix=='.gz':continue
    if f.suffix=='.map':continue
    cp(f,root/f)
for folder in py.rglob('__pycache__'):shutil.rmtree(folder,ignore_errors=True)
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
    for f in sorted(root.rglob('*')):
        if f.is_file() and (not f.is_symlink() or f.name=='python3.12'):
            z.write(f,f.relative_to(root.parent))
print('Checking relocated archive',archive,flush=True)
check=Path(tempfile.mkdtemp())/'test space'
with zipfile.ZipFile(archive) as z:
    for item in z.infolist():
        dest=Path(z.extract(item,check))
        if not win:dest.chmod(item.external_attr>>16 & 0o777)
base=check/root.name
env={**os.environ,'PATH':os.environ['SystemRoot']+'\\System32' if win else '/usr/bin:/bin','PYTHONUTF8':'1','WSBX_STATE_DIR':str(check/'state')}
def launch(*args,allowed=(0,)):
    cmd=[str(base/launcher),*args]
    r=sp.run(cmd,env=env,cwd=base)
    assert r.returncode in allowed,cmd
launch(allowed=(0,2))
launch('test/form-pair.test.mjs')
launch('test/workflow.test.mjs')
material=check/'材料'
material.mkdir()
pdf=material/'example.pdf'
c=Canvas(str(pdf))
c.setFont('Helvetica',32)
c.drawString(40,600,'1234567890')
c.save()
launch('../portable/smoke.mjs',str(pdf))
launch('brief.mjs','local',str(material),str(check/'output'))
assert (check/'output/人员总览.json').is_file()
print(hashlib.sha256(archive.read_bytes()).hexdigest(),archive.name)
