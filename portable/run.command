#!/bin/sh
cd "$(dirname "$0")" || exit 1
node=./runtime/node
if [ -f portable/universal.json ]; then
  if [ "$(uname -s)" != Darwin ] || [ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null)" != 1 ]; then
    echo "请在 Apple 芯片 Mac 上运行。Windows x64 请使用 run.cmd，其他平台请使用源码版。"
    exit 1
  fi
  node=./runtime/mac/node
fi
[ -x "$node" ] || { echo "缺少本机运行环境或执行权限，请重新解压完整安装包。"; exit 1; }
exec "$node" portable/start.mjs "$@"
