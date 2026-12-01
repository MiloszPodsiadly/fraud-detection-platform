#!/usr/bin/env bash
set -euo pipefail

scanner_directory="$(cd -- "$(dirname -- "$0")" && pwd)"
work="$(mktemp -d)"
mkdir "$work/bin"
cleanup() {
  rm -f -- "$work/bin/sleep" "$work/maven" "$work/attempts" "$work/waits" "$work/output"
  rmdir "$work/bin" "$work"
}
trap cleanup EXIT

cat > "$work/maven" <<'MAVEN'
#!/usr/bin/env bash
set -euo pipefail
attempt="$(cat "$RETRY_TEST_WORK/attempts")"
printf '%s\n' "$((attempt + 1))" > "$RETRY_TEST_WORK/attempts"
case "$1" in
  recovery)
    if (( attempt > 0 )); then exit 0; fi
    printf 'HTTP 429\nRetry-After: 008   \r\n'
    ;;
  exhaustion) printf 'HTTP 429\nRetry-After: 2\n' ;;
  compilation) printf 'HTTP 429\nCOMPILATION ERROR\n' ;;
  checksum) printf 'HTTP 429\nchecksum mismatch\n' ;;
  oversized) printf 'HTTP 429\nRetry-After: 99999999999999999999999\n' ;;
  fallback)
    if (( attempt > 0 )); then exit 0; fi
    printf 'HTTP 429\n'
    ;;
esac
exit 19
MAVEN
cat > "$work/bin/sleep" <<'SLEEP'
#!/usr/bin/env bash
printf '%s\n' "$1" >> "$RETRY_TEST_WORK/waits"
SLEEP
chmod +x "$work/bin/sleep"

run_case() {
  local scenario="$1" expected_status="$2" expected_attempts="$3" actual_status=0
  printf '0\n' > "$work/attempts"
  : > "$work/waits"
  RETRY_TEST_WORK="$work" PATH="$work/bin:$PATH" \
    bash "$scanner_directory/run-maven-with-bounded-retries.sh" bash "$work/maven" "$scenario" \
    > "$work/output" 2>&1 || actual_status=$?
  if [[ "$actual_status" != "$expected_status" || "$(cat "$work/attempts")" != "$expected_attempts" ]]; then
    printf 'Unexpected result for %s\n' "$scenario" >&2
    cat "$work/output" >&2
    exit 1
  fi
}

run_case recovery 0 2
[[ "$(cat "$work/waits")" == 8 ]]
run_case exhaustion 19 3
[[ "$(cat "$work/waits")" == $'2\n2' ]]
for scenario in compilation checksum oversized; do
  run_case "$scenario" 19 1
  [[ ! -s "$work/waits" ]]
done
grep -q 'beyond the remaining budget' "$work/output"
run_case fallback 0 2
[[ "$(cat "$work/waits")" =~ ^[2-4]$ ]]
printf 'Six Maven retry scenarios passed.\n'
