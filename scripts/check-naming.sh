#!/usr/bin/env bash
# Enforces the PG-<issue> convention. Env: HEAD_REF, BASE_REF. Stdin: one commit subject per line.
set -u
fail=0
err() { echo "::error::$1"; fail=1; }

if [ "$BASE_REF" = main ]; then
  # Release PR: its commits were already checked when they landed on develop.
  [ "$HEAD_REF" = develop ] || err "PRs into main must come from develop (got '$HEAD_REF')."
  exit "$fail"
fi

branch_re='^PG-([0-9]+)(-[A-Za-z0-9._-]+)?$'
if ! [[ $HEAD_REF =~ $branch_re ]]; then
  err "Branch '$HEAD_REF' must look like PG-123 or PG-123-ShortName (123 = its GitHub issue)."
  exit 1
fi
n=${BASH_REMATCH[1]}
commit_re="^PG-${n}([-: ]|\$)"
while IFS= read -r subject; do
  [ -z "$subject" ] && continue
  [[ $subject =~ $commit_re ]] || err "Commit '$subject' must start with PG-$n (the branch's issue), e.g. 'PG-$n: What changed'."
done
exit "$fail"
