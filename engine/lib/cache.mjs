// 提取结果缓存：按 路径+大小+修改时间 做键，重复运行时不再 OCR
// 放在状态目录（输出/.extract-cache.json），不进材料目录
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { STATE_DIR } from './paths.mjs';
import { extractDetailed } from './extract.mjs';

const CACHE_FILE = resolve(STATE_DIR, '.extract-cache.json');
let cache = null;

function load() {
  if (cache) return cache;
  try { cache = existsSync(CACHE_FILE) ? JSON.parse(readFileSync(CACHE_FILE, 'utf8')) : {}; }
  catch { cache = {}; }
  return cache;
}

function keyOf(file) {
  try {
    const st = statSync(file);
    return createHash('sha1').update(`${resolve(file)}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex');
  } catch { return null; }
}

let dirty = false;
export function extractCached(file) {
  const c = load();
  const k = keyOf(file);
  if (k && c[k]) return { ...c[k], cached: true };
  const res = extractDetailed(file);
  if (k) { c[k] = { text: res.text, level: res.level, reason: res.reason, primary: res.primary }; dirty = true; }
  return res;
}

export function saveCache() {
  if (!dirty || !cache) return;
  try { writeFileSync(CACHE_FILE, JSON.stringify(cache)); dirty = false; } catch { /* 忽略 */ }
}
