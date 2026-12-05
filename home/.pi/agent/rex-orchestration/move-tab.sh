#!/usr/bin/env bash
# move-tab.sh SRC_SESSION SRC_BLOCK SRC_WINDOW DST_SESSION NAME CWD SESSION_FILE
set -euo pipefail
src=$1 blk=$2 win=$3 dst=$4 name=$5 cwd=$6 file=$7
if rex capture -s "$src" -b "$blk" --trim 2>/dev/null | tail -n 6 | grep -q -E '^── [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]'; then echo "BUSY $name; skipped"; exit 3; fi
rex window close -s "$src" "$win" >/dev/null
sleep 1
out=$(rex window new -s "$dst" "$name" -c "$cwd" --focus=false --json -- pi --session "$file")
nb=$(printf '%s' "$out" | jq -r '.block_ids[0]')
sleep 6
if rex block call -s "$dst" -b "$nb" process | jq -e '.foreground.argv0=="pi"' >/dev/null; then echo "OK $name -> $dst"; else echo "FAILED $name: $(rex capture -s "$dst" -b "$nb" --trim | tail -5)"; exit 4; fi
