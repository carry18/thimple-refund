// 路径与状态：不依赖 playwright，供预检/梳理等纯本地步骤使用
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STATE_DIR = process.env.WSBX_STATE_DIR ? resolve(process.env.WSBX_STATE_DIR) : process.cwd();
export const PORTAL = 'https://info.tsinghua.edu.cn/f/info/xxfb_fg/xnzx/index';
export const WSBX_MAP = 'https://wsbx.tsinghua.edu.cn/wsyy/map';
export const WALLET_URL = /\/wsyy\/fpgl/;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function loadEnv() {
  // 依次尝试：状态目录 → 脚本所在目录（技能包内）→ 当前工作目录
  const here = fileURLToPath(new URL('.', import.meta.url));
  const candidates = [
    process.env.WSBX_ENV_FILE ? resolve(process.env.WSBX_ENV_FILE) : null,
    resolve(STATE_DIR, '.env'),
    resolve(here, '..', '.env'),   // 技能包 scripts/.env
    resolve(here, '.env'),         // 技能包 lib/.env（兜底）
    resolve(process.cwd(), '.env'),
  ];
  const envFile = candidates.filter(Boolean).find((f) => existsSync(f));
  if (!envFile) return;
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
