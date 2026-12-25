#!/usr/bin/env node
// 并行 OCR 预热：首次（缓存为空/材料有改动）时把「识别与归类」的文本提取拆给 N 个 worker。
// 结果按 lib/cache.mjs 的同一把 key（sha1(绝对路径|大小|mtimeMs)）写进 <STATE_DIR>/.extract-cache.json，
// 之后的 dry-run / pipeline 直接命中缓存，不再逐份等 OCR。
//
// 用法: node prewarm-ocr.mjs <材料目录> [--workers 4] [--force]
//   --workers N  并行 worker 数（默认 4，或 PREWARM_WORKERS）
//   --force      忽略已有缓存，全部重新提取
// 环境: WSBX_STATE_DIR 状态目录（与 pipeline 相同，默认 cwd）
//       WSBX_OCR      默认 tesseract（auto 会在 tesseract 读数弱时升级 PaddleOCR，每份要等数十秒）
// run.sh 主流程会自动调用；直接跑 pipeline.mjs 时可先手动跑一次本脚本。
import { readdirSync, statSync, readFileSync, writeFileSync, existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STATE_DIR } from './lib/paths.mjs';

const SELF = fileURLToPath(import.meta.url);
const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const flag = (name, def) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };

function walk(dir) {
  let out = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name.startsWith('_')) continue;   // 与 lib/organize.mjs 的 walk 一致：_ 开头是暂存/备份
      out = out.concat(walk(p));
    } else out.push(p);
  }
  return out;
}

function isManifestCsv(f) {
  if (!/\.csv$/i.test(f)) return false;
  try { return readFileSync(f, 'utf8').slice(0, 40).includes('文件,发票号'); } catch { return false; }
}

function keyOf(f) {
  const st = statSync(f);
  return createHash('sha1').update(`${resolve(f)}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex');
}

function listJobs(materialsDir) {
  return walk(materialsDir).filter((f) => !isManifestCsv(f)).map((file) => {
    const st = statSync(file);
    return { file, key: keyOf(file), size: st.size };
  });
}

// ── worker 模式（主进程用同一脚本 fork 自己）────────────────────────────
if (has('--worker')) {
  const idx = Number(flag('--worker', '0'));
  const count = Number(flag('--count', '1'));
  const listFile = flag('--list');
  const partFile = flag('--part');
  const jobs = JSON.parse(readFileSync(listFile, 'utf8'));
  const { extractDetailed } = await import('./lib/extract.mjs');
  const out = {};
  for (let i = idx; i < jobs.length; i += count) {
    const { file, key } = jobs[i];
    const t0 = Date.now();
    try {
      const r = extractDetailed(file);
      out[key] = { text: r.text, level: r.level, reason: r.reason, primary: r.primary };
      console.log(`  [w${idx}] ${((Date.now() - t0) / 1000).toFixed(1)}s ${r.level || '?'} ${file.split('/').pop()}`);
    } catch (e) {
      console.error(`  [w${idx}] ✗ ${file.split('/').pop()}：${e.message}`);
    }
  }
  writeFileSync(partFile, JSON.stringify(out));
  process.exit(0);
}

// ── 主进程：挑出没缓存的文件 → fork N 个 worker → 合并写回缓存 ──────────────
const M = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--workers');
if (!M) { console.error('用法: node prewarm-ocr.mjs <材料目录> [--workers 4] [--force]'); process.exit(1); }
const MATERIALS = resolve(M);
if (!existsSync(MATERIALS)) { console.error(`找不到材料目录：${M}`); process.exit(2); }

const CACHE_FILE = resolve(STATE_DIR, '.extract-cache.json');
let cache = {};
try { if (existsSync(CACHE_FILE)) cache = JSON.parse(readFileSync(CACHE_FILE, 'utf8')); } catch { cache = {}; }

const all = listJobs(MATERIALS);
const force = has('--force');
const missing = all.filter((j) => force || !cache[j.key]);
if (!missing.length) {
  console.log(`✓ OCR 缓存已齐全（${all.length} 个文件），跳过预热`);
  process.exit(0);
}

mkdirSync(STATE_DIR, { recursive: true });
const n = Math.max(1, Math.min(Number(flag('--workers', process.env.PREWARM_WORKERS || '4')) || 4, missing.length));
const tmpDir = mkdtempSync(join(STATE_DIR, '.prewarm-'));
const listFile = join(tmpDir, 'jobs.json');
writeFileSync(listFile, JSON.stringify(missing));
const env = { ...process.env, WSBX_OCR: process.env.WSBX_OCR || 'tesseract' };
console.log(`OCR 预热：${missing.length}/${all.length} 个文件待提取，${n} 路并行（WSBX_OCR=${env.WSBX_OCR}）`);

const t0 = Date.now();
function runWorker(i) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [SELF, '--worker', String(i), '--count', String(n), '--list', listFile, '--part', join(tmpDir, `part-${i}.json`)], { env, stdio: 'inherit' });
    child.on('exit', (code) => done(code));
    child.on('error', (e) => { console.error(`worker ${i} 启动失败：${e.message}`); done(1); });
  });
}
const codes = await Promise.all(Array.from({ length: n }, (_, i) => runWorker(i)));

let got = 0;
for (let i = 0; i < n; i++) {
  try {
    const part = JSON.parse(readFileSync(join(tmpDir, `part-${i}.json`), 'utf8'));
    Object.assign(cache, part);
    got += Object.keys(part).length;
  } catch { /* worker 失败或未产出，保留原缓存 */ }
}
try { writeFileSync(CACHE_FILE, JSON.stringify(cache)); } catch (e) { console.error(`写缓存失败：${e.message}`); }
rmSync(tmpDir, { recursive: true, force: true });
if (codes.some((c) => c !== 0)) console.error(`⚠ 有 worker 退出异常（${codes.join('/')}），已写入成功的 ${got} 条缓存`);
console.log(`OCR 预热完成：${got}/${missing.length} 个文件，${((Date.now() - t0) / 1000).toFixed(1)}s → ${CACHE_FILE}`);
