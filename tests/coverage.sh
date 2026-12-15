#!/usr/bin/env bash
# Line coverage of the unit tests (tests/unit.js), per file, as lcov plus a
# summary. GNOME Shell itself does not record GJS coverage, so the code that
# only runs inside the shell is covered by the headless runs, not measured.
#
#   tests/coverage.sh [output dir]   (default: a temporary folder)
set -uo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$(mktemp -d -t fluid-glass-coverage.XXXXXX)}"
mkdir -p "${OUT}"
GSETTINGS_BACKEND=memory gjs --coverage-prefix="file://${REPO}/fluid-glass" \
    --coverage-output="${OUT}" -m "${REPO}/tests/unit.js" >/dev/null || exit 1
python3 - "${OUT}/coverage.lcov" "${REPO}/fluid-glass/" <<'PY'
import sys
per = {}
cur = None
for line in open(sys.argv[1]):
    line = line.strip()
    if line.startswith('SF:'):
        cur = line[3:].split(sys.argv[2])[-1]
        per.setdefault(cur, [0, 0])
    elif line.startswith('LF:'):
        per[cur][0] = int(line[3:])
    elif line.startswith('LH:'):
        per[cur][1] = int(line[3:])
total = sum(v[0] for v in per.values())
hit = sum(v[1] for v in per.values())
for f, (lf, lh) in sorted(per.items()):
    print(f'  {100 * lh / max(lf, 1):5.1f}%  {lh:5d}/{lf:<5d} {f}')
print(f'Unit-test coverage: {hit}/{total} lines ({100 * hit / max(total, 1):.1f}%) in {len(per)} files')
PY
echo "lcov: ${OUT}/coverage.lcov"
