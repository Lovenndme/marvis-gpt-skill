#!/bin/sh
set -eu
umask 077
version=0.3.0
archive_hash=dede352132b4c9e98c5ef6a59f3b4903656b7286cf713bb187b76ef9f8fc35c9
manifest_hash=de122cde962895d3c70d07c9554fd4e2c0db36ec15279b201f6985b73d86a817
name="Marvis-GPT-Local-$version-macOS-Apple-Silicon.zip"
base="$HOME/Library/Application Support/MarvisGPTConnector/releases"
archive=''
while [ "$#" -gt 0 ]; do
  case "$1" in
    --archive) archive=$2; shift 2 ;;
    --install-root) base=$2; shift 2 ;;
    *) echo 'Unknown installer argument.' >&2; exit 2 ;;
  esac
done
if [ "$(uname -s)" != "Darwin" ]; then echo '此包适用于 macOS。' >&2; exit 1; fi
if [ "$(uname -m)" != "arm64" ] && [ "$(/usr/sbin/sysctl -in hw.optional.arm64 2>/dev/null || true)" != 1 ]; then
  echo '此包适用于 Apple 芯片的 Mac。' >&2; exit 1
fi
os_version=$(/usr/bin/sw_vers -productVersion)
if ! printf '%s\n' "$os_version" | /usr/bin/awk -F. '{exit !($1>13 || ($1==13 && $2>=5))}'; then
  echo '需要 macOS 13.5 或更新版本。' >&2; exit 1
fi
verify_dir() (
  cd "$1"
  actual=$(/usr/bin/shasum -a 256 manifest.sha256)
  [ "${actual%% *}" = "$manifest_hash" ] || { echo '清单校验失败。' >&2; exit 1; }
  /usr/bin/shasum -a 256 -c --status manifest.sha256
  [ -x runtime/node ] && [ -x './启动连接器.command' ]
)
mkdir -p "$base"
base=$(cd "$base" && pwd -P)
target="$base/$version"
if [ ! -d "$target" ]; then
  stage=$(/usr/bin/mktemp -d "$base/stage.XXXXXXXX")
  trap 'rm -rf "$stage"' EXIT
  trap 'exit 1' HUP INT TERM
  if [ -z "$archive" ]; then
    archive="$stage/$name"
    /usr/bin/curl --fail --show-error --silent --location --proto '=https' --proto-redir '=https' --retry 2 --output "$archive" "https://github.com/Lovenndme/marvis-gpt-skill/releases/download/v$version/$name"
  fi
  actual=$(/usr/bin/shasum -a 256 "$archive")
  [ "${actual%% *}" = "$archive_hash" ] || { echo '下载包 SHA-256 校验失败。' >&2; exit 1; }
  /usr/bin/ditto -x -k "$archive" "$stage/unpacked"
  ready="$stage/unpacked/Marvis-GPT-macOS-Apple-Silicon"
  verify_dir "$ready"
  "$ready/runtime/node" -e 'const fs=require("node:fs");try{fs.renameSync(process.argv[1],process.argv[2])}catch(e){if(!["EEXIST","ENOTEMPTY"].includes(e.code))throw e;}' "$ready" "$target"
fi
verify_dir "$target"
"$target/runtime/node" -e 'const p=require("node:path"),root=process.argv[1];console.log(JSON.stringify({version:"0.3.0",root,runtime:p.join(root,"runtime/node"),cli:p.join(root,"app/agent.cjs"),launcher:p.join(root,"启动连接器.command")}))' "$target"
