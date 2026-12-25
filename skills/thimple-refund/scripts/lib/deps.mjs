// 依赖探测：找出可用的 playwright（本目录、上级、其它安装位置），供脚本决定能否走浏览器步骤
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export function findPlaywright() {
  const candidates = [];
  // 1) 从当前脚本向上找 node_modules
  let dir = here;
  for (let i = 0; i < 6; i++) {
    candidates.push(resolve(dir, 'node_modules', 'playwright'));
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  // 2) 常见安装点（自用版、Codex/Claude 技能目录）
  const home = process.env.HOME || '';
  candidates.push(
    resolve(process.cwd(), 'node_modules', 'playwright'),
    resolve(home, '.codex/skills/thimple-refund/scripts/node_modules/playwright'),
    resolve(home, '.claude/skills/thimple-refund/node_modules/playwright'),
  );
  // 3) 显式指定
  if (process.env.WSBX_PLAYWRIGHT_DIR) candidates.unshift(process.env.WSBX_PLAYWRIGHT_DIR);
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) return null;
  // pnpm 的软链目录里通常还有真实路径，直接取 node_modules 根
  return hit.replace(/[\\/]node_modules[\\/]playwright$/, `${'/'}node_modules`);
}

export function requirePlaywrightOrExplain() {
  const root = findPlaywright();
  if (!root) {
    console.error([
      '缺少 playwright，浏览器相关步骤无法执行。',
      '修复（任选其一）：',
      '  1) 在本技能 scripts/ 目录执行：npm install',
      '  2) 复用已有安装：export WSBX_PLAYWRIGHT_DIR=/path/to/node_modules',
      '本地步骤（预检 / 梳理 / 预算表）不受影响，可继续使用。',
    ].join('\n'));
    return null;
  }
  process.env.NODE_PATH = [root, process.env.NODE_PATH].filter(Boolean).join(':');
  return root;
}
