from pathlib import Path
import sys,os,tempfile,zipfile,hashlib,subprocess as sp
from reportlab.pdfgen.canvas import Canvas
archive=Path(sys.argv[1])
win=sys.platform=='win32'
launcher='run.cmd' if win else 'run.command'
root=Path('thimple-refund')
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

if archive.name.endswith('-Universal.zip'):
    other=base/'runtime'/('mac' if win else 'win')
    sentinel=other/'keep-this.txt'
    sentinel.write_text('test')
    launch('prune','--confirm',allowed=(1,))
    assert sentinel.exists()
    sentinel.unlink()
    launch('prune')
    assert other.is_dir()
    launch('prune','--confirm')
    assert not other.exists()
    launch('prune','--confirm')
    launch(allowed=(0,2))
    launch('test/form-pair.test.mjs')
    launch('test/workflow.test.mjs')
    launch('../portable/smoke.mjs',str(pdf))
    launch('brief.mjs','local',str(material),str(check/'after'))
    assert (check/'after/人员总览.json').is_file()
