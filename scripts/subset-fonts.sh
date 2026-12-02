#!/usr/bin/env bash
# Rebuilds src/web/fonts/*.woff2 from the full variable fonts (SIL OFL, Google Fonts repo).
# Needs: pip install fonttools brotli. Usage: scripts/subset-fonts.sh <dir with Onest[wght].ttf and Unbounded[wght].ttf>
set -euo pipefail
SRC=${1:?folder with Onest[wght].ttf and Unbounded[wght].ttf}
OUT=$(dirname "$0")/../src/web/fonts
# Latin, Latin-1, Cyrillic with all Kazakh letters (Ғ Қ Ң Ү Ұ Һ Ә Ө І), punctuation, ₸, №, minus.
TEXT_RANGES="U+0020-007E,U+00A0-00FF,U+0400-045F,U+0490-04BB,U+04D8-04D9,U+04E8-04E9,U+2010-2027,U+2030-203A,U+20B8,U+2116,U+2212"
# Prices, sizes, times and counts only: digits, separators, ₸ м² × №, and basic Cyrillic for unit words.
NUM_RANGES="U+0020-007E,U+00A0,U+00B2,U+00D7,U+0401,U+0410-044F,U+0451,U+2013,U+2116,U+20B8,U+2212"
pyftsubset "$SRC/Onest[wght].ttf" --unicodes="$TEXT_RANGES" --layout-features='kern,liga,calt,tnum,lnum,case,ccmp,locl,mark,mkmk' --flavor=woff2 --output-file="$OUT/onest.woff2"
# Unbounded is pinned to one static weight (600): digits need no other weight, and it is 4x smaller.
fonttools varLib.instancer "$SRC/Unbounded[wght].ttf" wght=600 --static -o "$SRC/Unbounded-600.ttf" >/dev/null
pyftsubset "$SRC/Unbounded-600.ttf" --unicodes="$NUM_RANGES" --layout-features='kern,tnum,lnum,locl' --flavor=woff2 --output-file="$OUT/unbounded.woff2"
ls -l "$OUT"
