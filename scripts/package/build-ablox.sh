#!/usr/bin/env bash
set -euo pipefail

BUNDLE_DIR="${1:-dist/linux_x64}"
OUT="${2:-dist/archblox.ablox}"
VERSION="${3:-0.9.0}"

mkdir -p "$(dirname "$OUT")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/payload"
cp -r "$BUNDLE_DIR/." "$tmp/payload/"
cp packaging/ablox/installer.sh "$tmp/installer.sh"
sed -i "s/__VERSION__/${VERSION}/g" "$tmp/installer.sh"
# normalize desktop file name/content in payload
if [ -f "$tmp/payload/org.origaming.AppleBlox.desktop" ] && [ ! -f "$tmp/payload/org.origaming.Archblox.desktop" ]; then
  mv "$tmp/payload/org.origaming.AppleBlox.desktop" "$tmp/payload/org.origaming.Archblox.desktop"
fi
# ensure launcher is named archblox
if [ -f "$tmp/payload/appleblox" ] && [ ! -f "$tmp/payload/archblox" ]; then
  mv "$tmp/payload/appleblox" "$tmp/payload/archblox"
fi
if [ -f "$tmp/payload/appleblox-bin" ] && [ ! -f "$tmp/payload/archblox-bin" ]; then
  cp "$tmp/payload/appleblox-bin" "$tmp/payload/archblox-bin"
fi
if [ -f "$tmp/payload/appleblox.png" ] && [ ! -f "$tmp/payload/archblox.png" ]; then
  cp "$tmp/payload/appleblox.png" "$tmp/payload/archblox.png"
fi

# generate icon sizes if python/Pillow available
if command -v python3 >/dev/null 2>&1; then
  TMP_PAYLOAD="$tmp/payload" python3 - <<'PIMG'
from PIL import Image
from pathlib import Path
import os
src = Path('Archblox.png')
if src.exists():
    im = Image.open(src).convert('RGBA')
    for sz in (128,256,512):
        out = Path(os.environ['TMP_PAYLOAD'])/f'archblox-{sz}.png'
        im.resize((sz,sz), Image.LANCZOS).save(out)
PIMG
fi

tar -C "$tmp" -czf "$tmp/payload.tar.gz" payload installer.sh

cat > "$OUT" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail

# Archblox .ablox installer package
# Usage:
#   chmod +x archblox.ablox
#   ./archblox.ablox
#   ./archblox.ablox --uninstall

SELF="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/$(basename -- "${BASH_SOURCE[0]}")"
TMPDIR_ABLOX="$(mktemp -d "${TMPDIR:-/tmp}/archblox-ablox.XXXXXX")"
cleanup() { rm -rf "$TMPDIR_ABLOX"; }
trap cleanup EXIT

MARKER="__ABLOX_PAYLOAD__"
OFFSET=$(grep -abo "^${MARKER}$" "$SELF" | head -n1 | cut -d: -f1)
if [ -z "${OFFSET:-}" ]; then
  echo "archblox: invalid .ablox package (missing payload marker)" >&2
  exit 1
fi
PAYLOAD_START=$((OFFSET + ${#MARKER} + 1))

dd if="$SELF" of="$TMPDIR_ABLOX/payload.tar.gz" bs=1 skip="$PAYLOAD_START" status=none
tar -xzf "$TMPDIR_ABLOX/payload.tar.gz" -C "$TMPDIR_ABLOX"
export PAYLOAD_DIR="$TMPDIR_ABLOX/payload"
bash "$TMPDIR_ABLOX/installer.sh" "$@"
exit $?
__ABLOX_PAYLOAD__
STUB

cat "$tmp/payload.tar.gz" >> "$OUT"
chmod +x "$OUT"
echo "Built: $OUT"
ls -lh "$OUT"
