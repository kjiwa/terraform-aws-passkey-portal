#!/bin/sh
# Assertion helpers for the script tests. Sourced by each test file.
# shellcheck shell=sh

FAILURES=0

assert_eq() {
  if [ "$2" != "$3" ]; then
    printf '%s\n' "FAIL: $1: expected '$2', got '$3'" >&2
    FAILURES=$((FAILURES + 1))
  fi
}

# assert_status NAME EXPECTED COMMAND...
assert_status() {
  _assert_name="$1"
  _assert_want="$2"
  shift 2
  _assert_got=0
  "$@" >/dev/null 2>&1 || _assert_got=$?
  assert_eq "$_assert_name" "$_assert_want" "$_assert_got"
}

# make_work NAME: sets WORK to a new temporary directory that is removed when
# the test exits. The path is canonical because the scripts under test print
# canonical paths and macOS ends TMPDIR with a slash.
make_work() {
  _make_work_dir="$(mktemp -d "${TMPDIR:-/tmp}/$1.XXXXXX")"
  WORK="$(cd -- "$_make_work_dir" && pwd)"
  trap 'rm -rf "$WORK"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
}

finish() {
  [ "$FAILURES" -eq 0 ] || exit 1
  echo "ok"
}
