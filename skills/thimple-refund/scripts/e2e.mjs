#!/usr/bin/env node
// e2e 串联入口（⛔ 绝不点提交）：local(预检+梳理) → upload(上传+投递+核对) → status(固定模板「上传后状态」)
//
// 用法:
//   node e2e.mjs <材料目录> --out <输出目录> [--steps local]，对话展示后另跑 --steps upload,status
//        [--name 活动名称] [--type term-time] [--days 4] [--teachers 0] [--students 11]
//
// 说明:
//   - local  = `DRY=1 run.sh`：预检 + 归类 + 归组 + 投送清单（不开浏览器）
//   - upload = `run.sh`：本地 + 上传 + 投递 + 核对（要 WSBX_ENV_FILE / .env）
//   - status = `upload-status.mjs`：按 resources/templates/upload-status-template.md 生成
//              「上传后状态.md / 上传后状态.json」
//   - 本脚本【没有提交入口】：不点「提交」、不点「流转」；结束即停。
//   - 之后的「票夹勾选 → 跳转报销 → 填报销单 → 决算表 → 提交前检查」见 SKILL.md（需人工/Agent 在环）。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
let M = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) { i++; continue; }   // 跳过选项及其值
  if (!M) M = argv[i];
}
if (!M) { console.log('用法: node e2e.mjs <材料目录> --out <输出目录> [--steps local]，对话展示后另跑 --steps upload,status [--name ...] [--type term-time] ...'); process.exit(1); }

const OUT = resolve(opt('--out', process.env.WSBX_STATE_DIR || ''));
if (!OUT) { console.error('必须给 --out <输出目录>（或用 WSBX_STATE_DIR）'); process.exit(1); }
mkdirSync(OUT, { recursive: true });
const steps = String(opt('--steps', 'local')).split(',').map((s) => s.trim()).filter(Boolean);
const days = opt('--days', '3'), teachers = opt('--teachers', '0'), students = opt('--students', '0');
const env = { ...process.env, WSBX_STATE_DIR: OUT, OUT };
M = resolve(process.cwd(), M);   // 以调用者 cwd 为准转绝对路径（spawn 的 cwd 是脚本目录）
if (opt('--roster')) env.ROSTER=resolve(opt('--roster'));
if (opt('--type')) env.TYPE = opt('--type');
if (opt('--name')) env.NAME = opt('--name');

console.log('此脚本仅负责阶段 A。完整报销还需执行阶段 B，最终提交由本人完成。');
console.log(`   材料目录 ${M}\n   输出目录 ${OUT}\n   steps ${steps.join(' → ')}`);
const run = (cmd, args, e = env) => {
  console.log(`\n★ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd: here, env: e, stdio: 'inherit' });
  if (r.status !== 0) { console.error(`✗ 该步退出码 ${r.status}，已停（不继续往下）`); process.exit(r.status || 1); }
};

// Use the same Node runtime on both platforms, without relying on Bash.
env.WSBX_OCR ||= 'tesseract';
function pipeline(upload) {
  const args=['pipeline.mjs',M];
  if(env.ROSTER) args.push('--roster',env.ROSTER);
  if(env.SAMPLE) args.push('--sample',env.SAMPLE);
  if(env.PREWARM!=='0')
    run(process.execPath,['prewarm-ocr.mjs',M,'--workers',env.PREWARM_WORKERS||'4']);
  run(process.execPath,[...args,'--dry-run']);
  if(!upload) return;
  run(process.execPath,['precheck-manifest.mjs',OUT]);
  const gate=JSON.parse(readFileSync(resolve(OUT,'precheck-gate.json'),'utf8'));
  if(gate.canUpload!==true) throw Error('预检未通过，已停止上传');
  run(process.execPath,args);
}
if (steps.includes('local')) {
  pipeline(false);
  const summary=JSON.parse(readFileSync(resolve(OUT,'人员总览.json'),'utf8'));
  console.log('请立即在对话中展示本批人员总览，再逐人展示行程。\n'+summary.对话摘要);
  run(process.execPath, [resolve(here, 'precheck-manifest.mjs'), OUT]);
  try {
    const gate = JSON.parse(readFileSync(resolve(OUT, 'precheck-gate.json'), 'utf8'));
    if (gate.canUpload === false && process.env.STRICT !== '0') {
      console.log('\n⛔ 有缺材料 / 不可传票 → 整批先不传（补齐后重跑；STRICT=0 可继续）');
      process.exit(0);
    }
  } catch { /* 无 gate 就继续 */ }
}
if (steps.includes('local') && steps.includes('upload')) {
  console.log('已完成本地识别。Agent 发出名单和行程后，直接续跑 --steps upload,status，不必等用户回复。');
  process.exit(0);
}
if (steps.includes('upload')) {
  pipeline(true);
}
if (steps.includes('status')) {
  run(process.execPath, [resolve(here, 'upload-status.mjs'), '--out', OUT]);
  run(process.execPath, [resolve(here, 'make-check-list.mjs'), '--out', OUT]);
}
if (!existsSync(resolve(OUT, '上传后状态.md')) && steps.includes('status')) { console.error('✗ 未生成 上传后状态.md'); process.exit(1); }

if (steps.includes('status')) {
  console.log('上传状态已生成。完整报销继续阶段 B，已有 CL 单号先恢复原单。');
  console.log('生成或恢复草稿后执行 claim.reconcileTravelers，核对人员后继续填单、决算和暂存回读。');
} else if (steps.includes('upload')) {
  console.log('请继续运行 status 核对上传结果。');
} else if (steps.includes('local')) {
  console.log('请先发全批姓名和人数，再发逐人行程，按预检结果续跑 --steps upload,status。');
}
