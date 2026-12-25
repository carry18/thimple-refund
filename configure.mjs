import {status,save} from './account.mjs'
import {spawnSync} from 'node:child_process'
export function configure(force=false){
 const state=status()
 if(state==='ready'&&!force)return true
 if(state==='error')throw Error('请检查个人主目录 .thimple-refund 的读写权限')
 let pair
 const notice='仅在个人电脑保存。账号及密码将明文存入主目录 .thimple-refund/.env，供清华统一认证使用。取消可改为手动登录。'
 if(process.platform==='darwin'){
  const ask=(label,hidden=false)=>{
   let res=spawnSync('/usr/bin/osascript',['-e','activate','-e','text returned of (display dialog "'+label+'" default answer "" with title "THimple Refund"'+(hidden?' with hidden answer':'')+')'],{encoding:'utf8'})
   return res.status===0?res.stdout.replace(/\r?\n$/,''):''
  }
  const user=ask(notice+' 请输入学号或工号。')
  if(user.trim())pair={user,pass:ask('请输入清华统一认证密码。',true)}
 }else if(process.platform==='win32'){
  const code=`[Console]::OutputEncoding=[Text.Encoding]::UTF8
  Add-Type -AssemblyName System.Windows.Forms
  $f=New-Object Windows.Forms.Form
  $f.Text='THimple Refund';$f.Width=500;$f.Height=276;$f.StartPosition='CenterScreen';$f.TopMost=$true
  function AddField($type,$text,$x,$y,$width,$height){
    $c=New-Object ('System.Windows.Forms.'+$type);$c.Text=$text;$c.SetBounds($x,$y,$width,$height);$f.Controls.Add($c);return $c
  }
  $null=AddField Label '${notice}' 20 15 440 52
  $null=AddField Label '学号或工号' 20 78 105 26
  $u=AddField TextBox '' 135 74 320 26
  $null=AddField Label '统一认证密码' 20 122 110 26
  $p=AddField TextBox '' 135 118 320 26
  $p.UseSystemPasswordChar=$true
  $ok=AddField Button '保存到本机' 220 171 120 34
  $no=AddField Button '取消' 350 171 105 34
  $ok.DialogResult='OK';$no.DialogResult='Cancel';$f.AcceptButton=$ok;$f.CancelButton=$no
  if($f.ShowDialog() -eq 'OK'){@{user=$u.Text;pass=$p.Text}|ConvertTo-Json -Compress}
  $f.Dispose()`
  const r=spawnSync('powershell.exe',['-NoProfile','-STA','-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],{encoding:'utf8',windowsHide:true})
  if(!r.status&&r.stdout?.trim())try{pair=JSON.parse(r.stdout.replace(/^\uFEFF/,''))}catch{}
 }
 if(!pair?.user?.trim()||!pair?.pass?.trim())return false
 save(pair)
 return true
}
