#!/usr/bin/env bash
# Rebuilds the three pinned lists (requirements-cpu.txt, -gpu.txt, -dev.txt) from the loose lists (*.in).
#
# Run it only when you WANT newer library versions, then run the worker tests and one real voice + render job
# before deploying. Needs `uv` and Python 3.11 on Linux x86-64 (the same as the Modal image).
#
#   scripts/pin-requirements.sh                       # newest versions as of now
#   scripts/pin-requirements.sh 2026-12-11T12:00:00Z  # versions as they were at that moment
#
# The GPU list is made the way the Modal image is built: the CPU list is installed first, then pip is asked what
# it would add or change for the GPU list on top of it. That second answer is the GPU list (it wins where both
# lists name a library — the voice library needs numpy below 2).
set -euo pipefail
cd "$(dirname "$0")/.."
AS_OF="${1:-}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

header() { # name, extra line
  printf '# PINNED LIST — made by scripts/pin-requirements.sh from requirements-%s.in. Do not edit by hand.\n' "$1"
  printf '# Every library, and every library those need, is fixed to one exact version, so a worker deploy that changes no\n'
  printf '# code installs exactly the same libraries as the last one (code review 24/12/2026, finding 4).\n'
  printf '# To move to newer versions: edit requirements-%s.in if needed, run scripts/pin-requirements.sh, run the tests.\n' "$1"
  printf '%s\n' "$2"
}

compile() { # name
  uv pip compile "requirements-$1.in" --python-version 3.11 --python-platform x86_64-manylinux_2_28 \
    ${AS_OF:+--exclude-newer "$AS_OF"} --no-header --no-annotate -q -o "$TMP/$1.txt"
}

compile cpu
compile dev
{ header cpu '# Python 3.11, Linux x86-64 (the Modal image).'; sort -f "$TMP/cpu.txt"; } > requirements-cpu.txt
{ header dev '# Python 3.11, Linux x86-64 (CI and local tests).'; sort -f "$TMP/dev.txt"; } > requirements-dev.txt

uv venv -q -p 3.11 "$TMP/venv"
uv pip install -q -p "$TMP/venv/bin/python" -r "$TMP/cpu.txt" pip
"$TMP/venv/bin/pip" install --dry-run --quiet --report "$TMP/gpu.json" \
  ${AS_OF:+--uploaded-prior-to "$AS_OF"} -r requirements-gpu.in
{
  header gpu '# Installed on top of requirements-cpu.txt (modal_app.py installs both). Where a library is in both lists, this
# list wins: the voice library needs numpy below 2 and older versions of a few shared libraries.'
  "$TMP/venv/bin/python" - "$TMP/gpu.json" <<'PY'
import json, re, sys
pins = {re.sub(r"[-_.]+", "-", i["metadata"]["name"]).lower(): i["metadata"]["version"] for i in json.load(open(sys.argv[1]))["install"]}
print("\n".join(f"{k}=={v}" for k, v in sorted(pins.items())))
PY
} > requirements-gpu.txt
echo "Pinned: $(grep -c '==' requirements-cpu.txt) CPU, $(grep -c '==' requirements-gpu.txt) GPU, $(grep -c '==' requirements-dev.txt) dev libraries."
