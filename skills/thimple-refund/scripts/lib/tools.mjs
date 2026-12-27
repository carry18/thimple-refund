import {bundled} from './external.mjs';
// 外部命令行工具探测：缺什么、影响什么、怎么装
import { execSync } from 'node:child_process';
import { platform } from 'node:process';

export const PLATFORM = platform === 'win32' ? 'win' : platform === 'darwin' ? 'mac' : 'linux';

export const TOOLS = {
  pdftotext: {
    label: 'PDF 文本提取',
    affects: 'PDF 里的发票号/金额/日期/税号读不出来',
    fix: {
      mac: 'brew install poppler',
      linux: 'sudo apt install poppler-utils',
      win: 'choco install poppler  或  scoop install poppler',
    },
  },
  pdftoppm: {
    label: 'PDF 转图（扫描件 OCR）',
    affects: '扫描版 PDF 无法 OCR',
    fix: { mac: 'brew install poppler', linux: 'sudo apt install poppler-utils', win: 'choco install poppler' },
  },
  tesseract: {
    label: '截图 OCR',
    affects: '截图类材料（支付截图、水单照片）无法识别内容',
    fix: {
      mac: 'brew install tesseract tesseract-lang',
      linux: 'sudo apt install tesseract-ocr tesseract-ocr-chi-sim',
      win: 'choco install tesseract（中文包需另装 chi_sim.traineddata）',
    },
  },
  unzip: {
    label: 'ZIP/OFD/docx 解包',
    affects: 'OFD、docx、12306 下载的 zip 包无法读取',
    fix: { mac: '系统自带（若缺失：brew install unzip）', linux: 'sudo apt install unzip', win: 'Win10+ 自带 tar；或 choco install 7zip' },
  },
};

const cache = new Map();
export function available(bin) {
  if (bundled && Object.hasOwn(TOOLS,bin)) return true;
  if (cache.has(bin)) return cache.get(bin);
  let ok = false;
  try {
    execSync(PLATFORM === 'win' ? `where ${bin}` : `command -v ${bin}`, { stdio: 'ignore' });
    ok = true;
  } catch { ok = false; }
  cache.set(bin, ok);
  return ok;
}

/** 缺失工具清单（含影响与修复命令） */
export function missingTools() {
  return Object.entries(TOOLS)
    .filter(([bin]) => !available(bin))
    .map(([bin, meta]) => ({ bin, ...meta, fixCommand: meta.fix[PLATFORM] }));
}

/** 终端友好的缺失提示；返回是否全部可用 */
export function reportMissingTools(out = console) {
  const missing = missingTools();
  if (!missing.length) return true;
  out.warn('\n⚠ 缺少以下工具，相关能力会退化：');
  for (const m of missing) {
    out.warn(`  - ${m.bin}（${m.label}）：${m.affects}`);
    out.warn(`    修复：${m.fixCommand}`);
  }
  return false;
}
