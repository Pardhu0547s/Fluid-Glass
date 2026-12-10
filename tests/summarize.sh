#!/usr/bin/env bash
# Condense a headless-run log into driver results + deduplicated error kinds.
L="${1:-$(dirname "$0")/last-run.log}"
grep -E '\[FG-TEST\]' "$L" | sed -E 's/^.*\[FG-TEST\]/[FG-TEST]/' | cut -c1-220
echo "-- error kinds (count, signature)"
grep -oE 'JS ERROR.*|JS WARNING.*|Gjs-CRITICAL \*\*: [0-9:.]+ .{0,110}|Gjs-WARNING.*|offending signal was [a-z-]+ on [A-Za-z_]+|fluid-glass@pardhu0547s\.github\.io/[^ ]+' "$L" \
  | sed -E 's/[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]+ //; s/0x[0-9a-f]+/0x…/g' | cut -c1-170 | sort | uniq -c | sort -rn | head -40
