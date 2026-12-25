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
export function available(bin) { return ['pdftotext','pdfinfo','pdftoppm','unzip','tesseract'].includes(bin);
}
