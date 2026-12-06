#!/bin/sh
# Rebuilds every prop, the preview sheet and the manifest. Headless only; never opens the Blender UI.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ASSETS="$(cd "$HERE/../.." && pwd)/assets"
BLENDER="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
"$BLENDER" --factory-startup -b --python-exit-code 1 -P "$HERE/build_assets.py" -- "$ASSETS"
"$BLENDER" --factory-startup -b --python-exit-code 1 -P "$HERE/render_preview.py" -- "$ASSETS"
"$BLENDER" --factory-startup -b --python-exit-code 1 -P "$HERE/validate_manifest.py" -- "$ASSETS"
