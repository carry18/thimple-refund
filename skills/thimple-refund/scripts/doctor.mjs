#!/usr/bin/env node
// 环境依赖自检：逐项探测并给出安装处方，区分「本地模式 / 浏览器模式」两档就绪
// 用法：node doctor.mjs     退出码 0 全可用 / 2 仅本地可用 / 3 本地也不可用
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { TOOLS, available, PLATFORM } from './lib/tools.mjs';
import { findPlaywright } from './lib/deps.mjs';
import { loadEnv } from './lib/paths.mjs';

const rows = [];
const row = (ok, item, fix = '') => rows.push({ ok, item, fix });

// Node（硬门槛）
const nodeOk = Number(process.version.slice(1).split('.')[0]) >= 18;
row(nodeOk, `Node ${process.version}${nodeOk ? '' : '（需 ≥18）'}`, nodeOk ? '' : 'https://nodejs.org 或 brew install node');

// Python + openpyxl（名单读取）
const tryExec = (cmd) => { try { return execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return null; } };
const py = tryExec('python3 --version');
const oxl = py ? tryExec('python3 -c "import openpyxl; print(openpyxl.__version__)"') : null;
row(!!(py && oxl), `python3 ${py || '缺失'} + openpyxl ${oxl || '缺失'}（名单读取）`,
  PLATFORM === 'win' ? '安装 Python3 后 pip install openpyxl' : 'brew install python3 && pip3 install openpyxl');
const xml = py && tryExec('python3 -c "import lxml.etree; print(lxml.__version__)"');
row(!!xml, 'lxml（双表合计缓存）', 'python3 -m pip install lxml');
const req = py ? tryExec('python3 -c "import requests; print(requests.__version__)"') : null;
row(!!req, `python3 requests ${req || '缺失'}（12306 比价查价 fare_check.py）`, req ? '' : 'pip3 install requests');

// 外部命令行工具（本地识别）
for (const [bin, meta] of Object.entries(TOOLS)) {
  row(available(bin), `${bin}（${meta.label}）`, available(bin) ? '' : meta.fix[PLATFORM]);
}

// playwright（浏览器阶段）
const pw = findPlaywright();
row(!!pw, `playwright${pw ? `（复用 ${pw}）` : ''}`, pw ? '' : '在 scripts/ 下 npm install，或设 WSBX_PLAYWRIGHT_DIR');

// 系统 Chrome
const chromePath = {
  mac: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: '/usr/bin/google-chrome',
  win: '',
}[PLATFORM];
const chromeOk = chromePath ? existsSync(chromePath) : [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].some(p => p && existsSync(p+'/Google/Chrome/Application/chrome.exe')) || !!tryExec('where chrome');
row(chromeOk, '系统 Chrome（上传/核对需要）', chromeOk ? '' : '安装 Google Chrome（脚本不下载浏览器，只驱动系统 Chrome）');

// 凭据
loadEnv();
const envOk = !!(process.env.INFO_USER && process.env.INFO_PASS);
row(envOk, '.env 凭据（INFO_USER / INFO_PASS）', envOk ? '' : 'cp .env.example .env 后填写，chmod 600');

// 输出
console.log('══ THimple_refund 环境自检 ══');
for (const r of rows) console.log(`  ${r.ok ? '✓' : '✗'} ${r.item}${!r.ok && r.fix ? `\n      → ${r.fix}` : ''}`);

const localNeeds = ['pdftotext', 'pdftoppm', 'tesseract', 'unzip'];
const localReady = nodeOk && localNeeds.every((b) => available(b)) && !!(py && oxl && xml);
const browserReady = localReady && !!pw && chromeOk && envOk;
console.log('────────────────────');
console.log(`本地模式（识别/归类/预检/名单）：${localReady ? '✅ 可用' : '❌ 不可用'}`);
console.log(`浏览器模式（上传/投送/核对）：${browserReady ? '✅ 可用' : '⚠ 不可用（缺项见上，可先用 DRY=1 跑本地步骤）'}`);
process.exit(browserReady ? 0 : localReady ? 2 : 3);
