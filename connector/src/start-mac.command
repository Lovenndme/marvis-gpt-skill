#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ "$(uname -m)" != "arm64" ] && [ "$(/usr/sbin/sysctl -in hw.optional.arm64 2>/dev/null || true)" != "1" ]; then
  printf '%s\n' '此包适用于 Apple 芯片的 Mac。'
  exit 1
fi
exec ./runtime/node --use-env-proxy ./app/bootstrap.cjs
