#!/usr/bin/env bash
# Self-check for check-naming.sh. Usage: bash scripts/test-check-naming.sh
cd "$(dirname "$0")" || exit 1
bad=0
# expect <0|1> <head> <base> <commit subjects, newline separated>
expect() {
  want=$1; head=$2; base=$3; subjects=$4
  printf '%s\n' "$subjects" | HEAD_REF=$head BASE_REF=$base bash ./check-naming.sh >/dev/null
  got=$?; [ "$got" -ne 0 ] && got=1
  [ "$got" -eq "$want" ] || { echo "FAIL: want=$want got=$got head=$head base=$base subjects=[$subjects]"; bad=1; }
}
expect 0 PG-12 develop "PG-12: add rooms"
expect 0 PG-12-AddRooms develop $'PG-12-FixThing\nPG-12: second\nPG-12'
expect 1 PG-12 develop "PG-13: wrong issue"
expect 1 PG-12 develop "PG-123: prefix of a different issue"
expect 1 PG-12 develop "add rooms"
expect 1 PG-12 develop $'PG-12: ok\nfixup'
expect 1 feature/rooms develop "PG-12: x"
expect 1 pg-12 develop "PG-12: x"
expect 1 PG- develop "PG-1: x"
expect 0 develop main ""
expect 1 PG-12 main ""
exit $bad
