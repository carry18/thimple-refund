import zipfile,hashlib,os,json,re
from pathlib import Path
base=Path('dist')
base.mkdir(exist_ok=True)
source=Path('.')
sha=lambda b:hashlib.sha256(b).hexdigest()
locked=json.loads(Path('package-lock.json').read_text())['packages']
import tarfile,urllib.request,shutil
cache_root=Path('.cache')
cache_root.mkdir(exist_ok=True)
for name,digest in {'node-v22.23.2-darwin-arm64.tar.gz': '61130f394c1630d211dd50aecc4353d379480f36d3ac913cd85dbba1aed585c6', 'node-v22.23.2-win-x64.zip': '1177b4137ba5adaa56354ae40f1080c7450e8ae09cecb47da459d1c52ac99f97'}.items():
 archive=cache_root/name
 if not archive.exists():urllib.request.urlretrieve('https://nodejs.org/dist/v22.23.2/'+name,archive)
 if sha(archive.read_bytes())!=digest:raise ValueError('Node SHA256 mismatch')
 win=name.endswith('.zip')
 prefix=name.removesuffix('.zip' if win else '.tar.gz')
 with (zipfile.ZipFile(archive) if win else tarfile.open(archive)) as bundle:
  for suffix in ['LICENSE','node.exe' if win else 'bin/node']:
   k=prefix+'/'+suffix
   f=cache_root/k
   f.parent.mkdir(exist_ok=True,parents=True)
   f.write_bytes(bundle.read(k) if win else bundle.extractfile(k).read())
   if suffix=='bin/node':f.chmod(0o755)
Path('lang').mkdir(exist_ok=True)
for language in ['chi_sim','eng']:
 filename=language+'.traineddata.gz'
 shutil.copyfile(Path('node_modules/@tesseract.js-data')/language/'4.0.0_best_int'/filename,Path('lang')/filename)
common={}
for f in ['README.md','SKILL.md','guide.txt','skill.mjs','configure.mjs','account.mjs','session.mjs','login.mjs','prune.mjs','browser.mjs','bridge.mjs','convert.mjs','package.json','package-lock.json']:
 common[f]=Path(f)
for folder in ['node_modules','engine','lang']:
 for f in Path(folder).rglob('*'):
  k=f.as_posix()
  if not f.is_file() or f.is_symlink() or '.bin/' in k or k.endswith(('.map','.ts','.DS_Store')) or '@tesseract.js-data/' in k and k.endswith('.gz'):continue
  if any('pdfjs-dist/'+x in k for x in ['build/','web/','legacy/web/','types/']):continue
  if f.name.startswith('.') or f.suffix in ('.log','.png','.pdf','.jpg','.xlsx','.docx'):continue
  if folder=='node_modules' and not any(k.startswith(n+'/') for n in locked if n):continue
  common[k]=f
for f in (source/'resources').rglob('*'):
 if f.suffix in ('.md','.json'):common[f.relative_to(source).as_posix()]=f
common['.env.example']=b'INFO_USER=\nINFO_PASS=\n'
hashes=[]
for arch in ('Universal','Mac-arm64','Windows-x64'):
 files={**common}
 for system,platform,src,binary,native in [('Windows-x64','win32-x64','win-x64','node.exe','canvas-win32'),('Mac-arm64','darwin-arm64','darwin-arm64','bin/node','canvas-darwin')]:
  if arch not in ('Universal',system):
   files={k:v for k,v in files.items() if '@napi-rs/'+native not in k}
   continue
  cache=Path('.cache/node-v22.23.2-'+src)
  files['runtime/'+platform+'/'+Path(binary).name]=cache/binary
  files['runtime/'+platform+'/LICENSE']=cache/'LICENSE'
 files['runtime.json']=json.dumps({k:sha(v.read_bytes()) for k,v in files.items() if k.startswith(('runtime/','node_modules/@napi-rs/canvas-'))}).encode()
 z=base/('thimple-refund-'+arch+'.zip')
 with zipfile.ZipFile(z,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as a:
  for k,v in sorted(files.items()):
   name='thimple-refund/'+k
   assert Path(k).name not in ('auth.json','.env','invoices.json','Start.cmd','Start.command') and k not in ('app.mjs','index.html')
   if isinstance(v,bytes):a.writestr(name,v)
   else:a.write(v,name)
 with zipfile.ZipFile(z) as a:
  assert a.testzip() is None
  names=a.namelist()
  assert all(x.startswith('thimple-refund/') for x in names)
  for x in ['SKILL.md','resources/workflow.md','engine/pipeline.mjs','node_modules/playwright/package.json','skill.mjs','session.mjs','resources/templates/upload-status-template.md']:
   assert 'thimple-refund/'+x in names
  if arch!='Windows-x64':assert (a.getinfo('thimple-refund/runtime/darwin-arm64/node').external_attr>>16)&0o111
 hashes.append(sha(z.read_bytes())+'  '+z.name)
 print(z,z.stat().st_size,flush=True)
(base/'SHA256.txt').write_text('\n'.join(hashes)+'\n')
