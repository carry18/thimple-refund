#!/bin/bash
# 主流程：识别 → 按人归类 → 页面自检 → 每人一次性上传 → 同会话核对 → 就地补录
# 用法：bash run.sh <材料目录> [天数] [老师数] [学生数]
#   环境：SAMPLE=2 只抽查两张核对；AUTO_FILL=0 关闭自动补录；DRY=1 只识别与分组
#         PROBE=0 跳过浏览器内页面自检；WSBX_NO_HEAL=1 关闭选择器自愈写回；CHECK=1 先跑环境自检
#         PREWARM=0 关闭自动 OCR 并行预热；PREWARM_WORKERS=N 调整并行数（默认 4）
#   逐步骤模式见 run-legacy.sh
set -u
cd "$(dirname "$0")" || exit 1
NODE=${NODE:-node}
PY=${PY:-python3}
export NODE PY

# 可选：环境依赖自检（CHECK=1）
if [ "${CHECK:-0}" = "1" ]; then "$NODE" doctor.mjs || true; echo; fi
M=${1:?用法: bash run.sh <材料目录> [天数] [老师数] [学生数]}
M="$(cd "$M" 2>/dev/null && pwd)" || { echo "找不到材料目录：$1"; exit 2; }
DAYS=${2:-3}; TEACHERS=${3:-0}; STUDENTS=${4:-0}
OUT=${OUT:-$(cd "$M/.." && pwd)/输出}
mkdir -p "$OUT"
export WSBX_STATE_DIR="$OUT"
export WSBX_OCR=${WSBX_OCR:-tesseract}

# 首次没有 .extract-cache.json 时 4 路并行 OCR 预热 → 随后的 dry-run/pipeline 直接命中缓存
if [ "${PREWARM:-1}" != "0" ]; then
  "$NODE" prewarm-ocr.mjs "$M" --workers "${PREWARM_WORKERS:-4}" || true
fi

# 依赖探测：playwright 命中已有安装则软链复用
PW_ROOT=$("$NODE" -e "import('./lib/deps.mjs').then(m=>console.log(m.findPlaywright()||'')).catch(()=>{})" 2>/dev/null || true)
if [ -n "$PW_ROOT" ] && [ ! -e node_modules ]; then ln -sfn "$PW_ROOT" node_modules 2>/dev/null && echo "  · 复用已有 playwright：$PW_ROOT"; fi

# 凭据探测：向上找项目里的 .env
if [ -z "${WSBX_ENV_FILE:-}" ] && [ -z "${INFO_USER:-}" ]; then
  d="$M"; for _ in 1 2 3 4 5; do
    d="$(cd "$d/.." && pwd)"
    [ -f "$d/.env" ] && { export WSBX_ENV_FILE="$d/.env"; echo "  · 复用凭据：$d/.env"; break; }
  done
fi

if [ -z "$PW_ROOT" ] && [ -z "${DRY:-}" ]; then
  echo "  跳过浏览器阶段：缺 playwright（可先 DRY=1 只看分组，或在本目录 npm install）"
  DRY=1
fi
PIPE_ARGS=("$M"); [ -n "${SAMPLE:-}" ] && PIPE_ARGS+=(--sample "$SAMPLE"); [ -n "${DRY:-}" ] && PIPE_ARGS+=(--dry-run); [ -n "${ROSTER:-}" ] && PIPE_ARGS+=(--roster "$ROSTER")
# 上传前自动 precheck：先 dry-run 出投送清单 → 发票清单 → precheck.json（pipeline 会据此拦下 skip-invalid）
if [ -z "${DRY:-}" ]; then
  PIPE_ARGS_D=("$M"); [ -n "${ROSTER:-}" ] && PIPE_ARGS_D+=(--roster "$ROSTER"); PIPE_ARGS_D+=(--dry-run)
  "$NODE" pipeline.mjs "${PIPE_ARGS_D[@]}" > /dev/null 2>&1 || true
  "$NODE" precheck-manifest.mjs "$OUT" || true
  if [ "${STRICT:-1}" != "0" ] && [ -f "$OUT/precheck-gate.json" ]; then
    GATE=$("$NODE" -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(j.canUpload?"1":"0")' "$OUT/precheck-gate.json" 2>/dev/null || echo 1)
    if [ "$GATE" != "1" ]; then echo "⛔ 有缺材料/不可传票 → 整批先不传（补齐后重跑；STRICT=0 可继续）"; exit 0; fi
  fi
fi
"$NODE" pipeline.mjs "${PIPE_ARGS[@]}"

echo; echo "产物：$OUT"
