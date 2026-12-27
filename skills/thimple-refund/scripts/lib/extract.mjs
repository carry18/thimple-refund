// 文本提取：三级递进 OCR
//   L1 pdftotext     文字型 PDF（高铁票、电子发票）—— 最快最准
//   L2 tesseract     pdftoppm 渲染 / 图片，多 --psm 交叉验证
//   L3 PaddleOCR     向量路径 PDF、tesseract 无输出或乱码时兜底
// 返回 { text, level, reason }；level 便于审计"这份材料是靠哪级读出来的"。
import {execute as execFileSync} from './external.mjs';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { available, TOOLS, PLATFORM } from './tools.mjs';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff']);
const OCR_LANG = process.env.OCR_LANG || 'chi_sim+eng';
// OCR 策略：auto（默认，按需升级 L3）/ tesseract（只跑 L2，最快）/ paddle（总是 L3，最准最慢）
const OCR_MODE = process.env.WSBX_OCR || 'auto';

/** 临时目录：优先项目内 tmp（敏感材料不外泄到系统临时区），失败再退 /tmp */
function workDir(tag) {
  const base = process.env.WSBX_TMP_DIR || join(process.cwd(), 'tmp');
  try {
    if (!existsSync(base)) execFileSync('mkdir', ['-p', base]);
    return mkdtempSync(join(base, `${tag}-`));
  } catch {
    return mkdtempSync(join(tmpdir(), `${tag}-`));
  }
}

function run(cmd, args, opts = {}) {
  try {
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      timeout: 240_000,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
      ...opts,
    });
  } catch {
    return '';
  }
}

const uniqLines = (texts) => {
  const set = new Set();
  for (const t of texts) for (const line of (t || '').split('\n')) {
    const v = line.replace(/\s+/g, ' ').trim();
    if (v) set.add(v);
  }
  return [...set].join('\n');
};

/** L2：tesseract，多 psm 交叉验证（金额/日期在照片上常被遮挡，换模式可能读出来） */
function tesseractImage(file) {
  const buf = readFileSync(file);
  const modes = ['6', '11', '4'];
  const outputs = [];
  for (const psm of modes) {
    const out = run('tesseract', ['stdin', 'stdout', '-l', OCR_LANG, '--psm', psm], {
      input: buf,
      stdio: ['pipe', 'pipe', 'ignore'], // 必须 pipe，否则 input 被忽略
    });
    if (out.trim()) outputs.push(out);
    if (outputs.length && psm === '6' && out.trim().length > 40) continue; // 已有可用结果，继续补 11 取数字
  }
  return uniqLines(outputs);
}

let paddlePy; // undefined=未探测, null=不可用
function findPaddlePython() {
  if (paddlePy !== undefined) return paddlePy;
  for (const c of ['python3.10', 'python3.11', 'python3', 'python']) {
    if (!available(c)) continue;
    const probe = run(c, ['-c', 'import paddleocr'], { stdio: ['ignore', 'ignore', 'ignore'] });
    // import 成功时 run 返回 ''，失败也返回 ''；改用退出码探测
    try {
      execFileSync(c, ['-c', 'import paddleocr'], { stdio: 'ignore', timeout: 60_000 });
      paddlePy = c;
      return c;
    } catch { /* 换下一个 */ }
  }
  paddlePy = null;
  return null;
}

/** L3：PaddleOCR（需 python + paddleocr；模型首次运行自动下载） */
function paddleImage(file) {
  const py = findPaddlePython();
  if (!py) return '';
  const b64 = readFileSync(file).toString('base64');
  const code = `
import sys, base64, os, tempfile, warnings
warnings.filterwarnings('ignore')
from paddleocr import PaddleOCR
data = base64.b64decode(sys.stdin.read())
fd, path = tempfile.mkstemp(suffix='.png')
os.write(fd, data); os.close(fd)
try:
    ocr = PaddleOCR(use_doc_orientation_classify=False, use_doc_unwarping=False, use_textline_orientation=False)
    texts = []
    for r in ocr.predict(path):
        texts.extend(r.get('rec_texts', []))
    print('\\n'.join(texts))
finally:
    os.unlink(path)
`;
  return run(py, ['-c', code], { input: b64, stdio: ['pipe', 'pipe', 'ignore'] });
}

/** PDF → PNG（本项目 tmp），返回图片路径数组；dir 由 pdfText 传进来，避免重复建目录导致 tmp 泄漏 */
function renderPdf(file, dpi = 200, maxPages = 3, dir = workDir('pdf')) {
  run('pdftoppm', ['-png', '-r', String(dpi), '-f', '1', '-l', String(maxPages), file, join(dir, 'p')]);
  return readdirSync(dir).filter((n) => n.endsWith('.png')).sort().map((n) => join(dir, n));
}

/** PDF：L1 文本 → L2 tesseract → L3 PaddleOCR */
function pdfText(file) {
  const direct = run('pdftotext', ['-layout', file, '-']);
  if (direct.trim().length > 40) return { text: direct, level: 'L1' };

  if (!available('pdftoppm')) {
    return { text: direct, level: 'L1', reason: `PDF 无可提取文本，且缺 pdftoppm（渲染）→ ${TOOLS.pdftoppm.fix[PLATFORM]}` };
  }
  const dir = workDir('pdf');
  let text = '';
  try {
    const pages = renderPdf(file, 200, 3, dir);
    if (!pages.length) return { text: direct, level: 'L1', reason: 'PDF 渲染失败（pdftoppm 无输出）' };

    if (available('tesseract')) {
      text = uniqLines(pages.map((p) => tesseractImage(p)));
    }
    const deep = OCR_MODE === 'paddle' || process.env.WSBX_DEEP_OCR === '1';
    const weak = text.trim().length < 20 || !/\d[\d,]*[.,]\d{2}/.test(text);
    if (OCR_MODE === 'tesseract' || (!deep && !weak)) return { text, level: 'L2' };
    // 扫描件才补跑 PaddleOCR 并合并（L1 已失败、且 L2 结果偏弱时才走到这里）
    const l3 = uniqLines(pages.map((p) => paddleImage(p)));
    if (l3.trim().length > 20) {
      return { text: text.trim() ? uniqLines([text, l3]) : l3, primary: l3, level: text.trim() ? 'L2+L3' : 'L3' };
    }
    if (text.trim().length > 20) return { text, level: 'L2' };
    return { text: text || direct, level: 'L3', reason: 'L2/L3 均未识别出有效文本（可能扫描质量差）' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function ofdText(file) {
  const dir = workDir('ofd');
  try {
    run('unzip', ['-o', '-q', file, '-d', dir]);
    let text = '';
    const walk = (d) => {
      for (const name of readdirSync(d)) {
        const p = join(d, name);
        if (statSync(p).isDirectory()) { walk(p); continue; }
        if (/\.(xml|txt)$/i.test(name)) text += readFileSync(p, 'utf8').replace(/<[^>]+>/g, ' ') + '\n';
      }
    };
    walk(dir);
    return { text, level: 'L1' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function uc(s) { return s; }
function docxText(file) {
  const dir = workDir('docx');
  try {
    run('unzip', ['-o', '-q', file, '-d', dir]);
    const doc = join(dir, 'word/document.xml');
    if (!existsSync(doc)) return { text: '', level: 'L1', reason: 'docx 内无 document.xml' };
    const text = readFileSync(doc, 'utf8').replace(/<w:p[ >]/g, '\n<w:p ').replace(/<[^>]+>/g, '');
    if (text.trim().length > 20) return { text, level: 'L1' };
    // 没有文字 → 多半是粘贴的截图：取 word/media 里的图片再 OCR
    const media = join(dir, 'word/media');
    if (!existsSync(media)) return { text: '', level: 'L1', reason: 'docx 无文字也无内嵌图片' };
    const imgs = readdirSync(media).filter((n) => /\.(png|jpe?g|webp)$/i.test(n)).sort();
    if (!imgs.length) return { text: '', level: 'L1', reason: 'docx 无文字也无内嵌图片' };
    let ocr = '';
    for (const img of imgs.slice(0, 5)) {
      const res = extractDetailed(join(media, img));
      ocr += res.text + '\n';
    }
    return { text: uc(ocr), level: `DOCX+${ocr ? 'OCR' : '空'}`, reason: ocr.trim() ? '' : 'docx 内嵌图片未识别出文字' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 提取文本并给出失败原因/所用层级 */
export function extractDetailed(file) {
  const ext = extname(file).toLowerCase();
  const need = (bin, what) => {
    if (available(bin)) return null;
    return `缺少 ${bin}（${what}）；修复：${TOOLS[bin].fix[PLATFORM]}`;
  };

  if (ext === '.txt' || ext === '.csv' || ext === '.md') {
    return { text: readFileSync(file, 'utf8'), level: 'L1' };
  }
  if (IMAGE_EXT.has(ext)) {
    if (!available('tesseract')) {
      const l3 = paddleImage(file);
      if (l3.trim()) return { text: l3, level: 'L3' };
      return { text: '', level: 'L0', reason: need('tesseract', '截图 OCR') };
    }
    let text = tesseractImage(file);
    // PaddleOCR 每个文件要起一次 Python 进程（模型加载 ~20s），批量场景太贵。
    // 默认按需升级：L2 没读出字，或读到了字但缺"金额/日期"这类硬线索时才跑 L3。
    // 需要高精度（少量关键文件）时设 WSBX_DEEP_OCR=1 强制走 L3。
    const deep = OCR_MODE === 'paddle' || process.env.WSBX_DEEP_OCR === '1';
    const weak = text.trim().length < 20 || !/\d[\d,]*[.,]\d{2}/.test(text);
    if (OCR_MODE === 'tesseract' || (!deep && !weak)) return { text, level: 'L2' };
    const l3 = paddleImage(file);
    if (l3.trim()) {
      const merged = text.trim() ? uniqLines([text, l3]) : l3;
      // primary = PaddleOCR 原文：姓名等语义字段以它为准（tesseract 常读错）
      return { text: merged, primary: l3, level: text.trim() ? 'L2+L3' : 'L3' };
    }
    if (text.trim().length > 20) return { text, level: 'L2' };
    return { text: '', level: 'L3', reason: 'OCR 未识别出文字（图像可能过小/无文字/严重遮挡）' };
  }
  if (ext === '.pdf') {
    if (!available('pdftotext')) {
      const miss = need('pdftotext', 'PDF 文本提取');
      return { text: '', level: 'L0', reason: miss };
    }
    return pdfText(file);
  }
  if (ext === '.zip') {
    const miss = need('unzip', 'ZIP 解包');
    if (miss) return { text: '', level: 'L0', reason: miss };
    const dir = workDir('zip');
    try {
      run('unzip', ['-o', '-q', file, '-d', dir]);
      const inner = readdirSync(dir).find((n) => /\.(pdf|ofd|txt)$/i.test(n));
      if (!inner) return { text: '', level: 'L0', reason: 'ZIP 内未找到 PDF/OFD' };
      const res = extractDetailed(join(dir, inner));
      return res.reason ? { ...res, reason: `包内 ${inner}：${res.reason}` } : res;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  if (ext === '.ofd') {
    const miss = need('unzip', 'OFD 解包');
    if (miss) return { text: '', level: 'L0', reason: miss };
    return ofdText(file);
  }
  if (ext === '.docx') {
    const miss = need('unzip', 'docx 解包');
    if (miss) return { text: '', level: 'L0', reason: miss };
    return docxText(file);
  }
  return { text: '', level: 'L0', reason: `不支持的文件类型 ${ext}` };
}

export function extractText(file) {
  return extractDetailed(file).text;
}
