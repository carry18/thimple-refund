#!/bin/bash
# 一条命令跑完整流程：预检 → 上传（含盘点）→ 梳理
# 用法：bash run.sh <材料目录> [天数] [老师数] [学生数]
# 依赖自动探测：playwright 找不到就跳过上传；.env 找不到就向上找项目里的那份
set -u
cd "$(dirname "$0")" || exit 1
NODE=${NODE:-node}
PY=${PY:-python3}
export NODE PY          # 供 bash -c 子 shell 使用
HEADLESS=${HEADLESS:-0}
WAIT=${WAIT:-8000}
export WSBX_OCR=${WSBX_OCR:-tesseract}

M=${1:?用法: bash run.sh <材料目录> [天数] [老师数] [学生数]}
M="$(cd "$M" 2>/dev/null && pwd)" || { echo "找不到材料目录：$1"; exit 2; }
DAYS=${2:-3}; TEACHERS=${3:-0}; STUDENTS=${4:-0}
OUT=${OUT:-$(cd "$M/.." && pwd)/输出}
mkdir -p "$OUT"
export WSBX_STATE_DIR="$OUT"
INVOICES=${INVOICES:-$OUT/invoices.json}

# —— 依赖探测：playwright ——
PW_ROOT=$("$NODE" -e "import('./lib/deps.mjs').then(m=>console.log(m.findPlaywright()||'')).catch(()=>{})" 2>/dev/null || true)
if [ -n "$PW_ROOT" ] && [ ! -e node_modules ]; then
  ln -sfn "$PW_ROOT" node_modules 2>/dev/null && echo "  · 复用已有 playwright：$PW_ROOT"
fi

# —— 凭据探测：本地无 .env 时向上找 ——
if [ -z "${WSBX_ENV_FILE:-}" ] && [ -z "${INFO_USER:-}" ]; then
  d="$M"
  for _ in 1 2 3 4 5; do
    d="$(cd "$d/.." && pwd)"
    if [ -f "$d/.env" ]; then export WSBX_ENV_FILE="$d/.env"; echo "  · 复用凭据：$d/.env"; break; fi
  done
fi
HAS_CRED=$("$NODE" -e "import('./lib/paths.mjs').then(m=>{m.loadEnv();console.log(process.env.INFO_USER&&process.env.INFO_PASS?'1':'')})" 2>/dev/null || true)

declare -a NAMES=() CODES=()
run() {
  local name=$1; shift
  echo; echo "════════ $name ════════"
  "$@"; local code=$?
  NAMES+=("$name"); CODES+=("$code")
  [ $code -ne 0 ] && echo "  ↑ 退出码 ${code}（继续）"
  return 0
}

run "1. 材料清单" bash -c "find '$M' -type f -not -name '.DS_Store' -not -path '*/_*' -not -path '*/.*' | sed 's|^$M/||' | sort | tee '$OUT/材料清单.txt'"

run "2. 预检" bash -c "find '$M' -type f \( -iname '*.pdf' -o -iname '*.ofd' \) -not -name '.DS_Store' -not -path '*/_*' -not -path '*/.*' > '$OUT/待检.txt'
if [ -s '$OUT/待检.txt' ]; then $NODE precheck.mjs '$OUT/待检.txt' --out '$OUT/precheck.json'; else echo '  无 PDF/OFD，跳过'; fi"

run "3. 上传" bash -c "'$PY' - '$OUT/precheck.json' '$OUT/待上传.txt' <<'PYEOF'
import json, sys, os
p = sys.argv[1]
rows = json.load(open(p, encoding='utf-8')) if os.path.exists(p) else []
ok = [r['file'] for r in rows if r.get('verdict') == 'upload']
open(sys.argv[2], 'w').write('\n'.join(ok) + '\n')
print(f'  可上传 {len(ok)} 个')
PYEOF
if [ ! -s '$OUT/待上传.txt' ]; then echo '  无可上传发票（本批只有附件）';
elif [ -z '$PW_ROOT' ]; then echo '  跳过上传：缺 playwright（在本目录 npm install，或 export WSBX_PLAYWRIGHT_DIR=…）';
elif [ -z '$HAS_CRED' ]; then echo '  跳过上传：缺凭据（在 .env 填 INFO_USER / INFO_PASS）';
elif [ '$HEADLESS' = '1' ]; then $NODE upload-batch.mjs '$OUT/待上传.txt' --headless --verify --wait $WAIT;
else $NODE upload-batch.mjs '$OUT/待上传.txt' --headed --wait $WAIT; fi"

run "3b. 盘点" bash -c "if [ -s '$OUT/待上传.txt' ] && [ -n '$PW_ROOT' ] && [ -n '$HAS_CRED' ]; then echo '  上传步骤已在同一会话内盘点，此处跳过'; else echo '  沿用现有快照'; fi"

# —— 4. 逐票核对（PDF vs 系统明细）——
run "4. 逐票核对" bash -c '
if [ "${CHECK:-1}" = "0" ]; then echo "  已跳过（CHECK=0）"; exit 0; fi
if [ -s "$2" ]; then echo "  上传会话内已完成核对（verify.json），此处跳过"; exit 0; fi
ok=0; bad=0; skip=0
while IFS= read -r f; do
  [ -z "$f" ] && continue
  [ -f "$f" ] || continue
  out=$($NODE check-invoice.mjs "$f" 2>&1); rc=$?
  name=$(basename "$f")
  if [ $rc -eq 0 ]; then ok=$((ok+1)); echo "  ✓ $name";
  elif echo "$out" | grep -q "不在票夹\|未找到"; then skip=$((skip+1)); echo "  – $name（票夹无此票，跳过）";
  else bad=$((bad+1)); echo "  ✗ $name（退出码 $rc）"; echo "$out" | grep -E "✗|不一致|缺失" | head -3 | sed "s/^/      /"; fi
done < "$1"
echo "  核对结果：通过 $ok，异常 $bad，跳过 $skip"' _ "$OUT/待上传.txt" "$OUT/verify.json"

# —— 5. 材料梳理（乱序文件 → 对应发票，产出投送清单）——
run "5. 材料梳理" bash -c '"$0" organize.mjs "$1" --invoices "$2" --out "$3"' "$NODE" "$M" "$INVOICES" "$OUT/投送清单.csv"

# —— 6. 材料投送（只处理 确认=Y 的行）——
run "6. 材料投送" bash -c '
if [ "${DISPATCH:-1}" = "0" ]; then echo "  已跳过（DISPATCH=0）"; exit 0; fi
LIST="$1"
if [ ! -s "$LIST" ]; then echo "  无投送清单，跳过"; exit 0; fi
n=$(awk -F, "NR>1 && \$NF ~ /Y/ {c++} END{print c+0}" "$LIST")
echo "  待投送附件 $n 条"
[ "$n" = "0" ] && exit 0
'"$NODE"' dispatch.mjs "$LIST"' _ "$OUT/投送清单.csv"

echo; echo "════════ 汇总 ════════"
for i in "${!NAMES[@]}"; do printf '  %-14s %s\n' "${NAMES[$i]}" "$([ "${CODES[$i]}" -eq 0 ] && echo 成功 || echo "退出码 ${CODES[$i]}")"; done
echo "  产物：$OUT"
