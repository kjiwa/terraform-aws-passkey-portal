#!/bin/sh
# Tests for scripts/people.sh with a stub aws that records its arguments and
# payload and returns canned invoke output.
set -eu

TESTS_DIR="$(
  unset CDPATH
  cd -- "$(dirname -- "$0")" && pwd
)"
readonly TESTS_DIR
readonly PEOPLE="$TESTS_DIR/../people.sh"
readonly SECRET="s3cret-Mail-Pass-0123"
# shellcheck source=lib.sh
. "$TESTS_DIR/lib.sh"

make_work test_people
mkdir -p "$WORK/bin" "$WORK/jqonly"
cat >"$WORK/bin/aws" <<'STUB'
#!/bin/sh
: >"$STUB_DIR/aws.args"
while [ "$#" -gt 0 ]; do
  printf '%s\n' "$1" >>"$STUB_DIR/aws.args"
  case "$1" in
  --payload) printf '%s\n' "$2" >"$STUB_DIR/payload" ;;
  esac
  _last="$1"
  shift
done
[ -z "${STUB_BODY+x}" ] || printf '%s' "$STUB_BODY" >"$_last"
if [ -n "${STUB_META+x}" ]; then
  printf '%s\n' "$STUB_META"
else
  printf '%s\n' '{"StatusCode":200}'
fi
exit "${STUB_EXIT:-0}"
STUB
chmod +x "$WORK/bin/aws"
ln -s "$(command -v jq)" "$WORK/jqonly/jq"

STDOUT="$WORK/stdout"
STDERR="$WORK/stderr"
OK_BODY='{"handle":"ada"}'

# run_people ARGS...: runs the script with the stub aws first on PATH.
run_people() {
  rm -f "$WORK/payload" "$WORK/aws.args"
  _run_status=0
  env PATH="$WORK/bin:$PATH" STUB_DIR="$WORK" PEOPLE_FUNCTION=fn \
    STUB_BODY="${STUB_BODY-$OK_BODY}" "$@" >"$STDOUT" 2>"$STDERR" || _run_status=$?
  unset STUB_META STUB_EXIT STUB_BODY
}

payload() { jq -c . "$WORK/payload"; }

check_payload() {
  run_people sh "$PEOPLE" "$@"
  assert_eq "$*: status" 0 "$_run_status"
  assert_eq "$*: payload" "$EXPECT" "$(payload)"
}

STUB_BODY='{"people":[]}' EXPECT='{"action":"list","args":{}}' check_payload list
EXPECT='{"action":"add","args":{"handle":"ada","recovery_email":"ada@example.org","admin":false}}' \
  check_payload add ada ada@example.org
EXPECT='{"action":"add","args":{"handle":"ada","recovery_email":"ada@example.org","admin":true}}' \
  check_payload add ada ada@example.org --admin
EXPECT='{"action":"add","args":{"handle":"ada","recovery_email":"ada@example.org","admin":true}}' \
  check_payload add ada --admin ada@example.org
EXPECT='{"action":"resend","args":{"handle":"ada"}}' check_payload resend ada
EXPECT='{"action":"reset","args":{"handle":"ada"}}' check_payload reset ada
EXPECT='{"action":"disable","args":{"handle":"ada"}}' check_payload disable ada
EXPECT='{"action":"enable","args":{"handle":"ada"}}' check_payload enable ada
EXPECT='{"action":"grant_admin","args":{"handle":"ada"}}' check_payload grant-admin ada
EXPECT='{"action":"revoke_admin","args":{"handle":"ada"}}' check_payload revoke-admin ada
EXPECT='{"action":"delete","args":{"handle":"ada"}}' check_payload delete ada

# Invocation flags.
run_people sh "$PEOPLE" enable ada
ARGS="$(tr '\n' ' ' <"$WORK/aws.args")"
case "$ARGS" in
"lambda invoke --function-name fn --cli-binary-format raw-in-base64-out "*) ;;
*) assert_eq "invoke flags" "lambda invoke --function-name fn ..." "$ARGS" ;;
esac
case "$ARGS" in
*--cli-connect-timeout*--cli-read-timeout*) ;;
*) assert_eq "invoke timeouts" "present" "$ARGS" ;;
esac

# Function name: option, environment, missing.
run_people sh "$PEOPLE" --function other enable ada
assert_eq "--function wins" "other" "$(sed -n '4p' "$WORK/aws.args")"
run_people env -u PEOPLE_FUNCTION sh "$PEOPLE" enable ada
assert_eq "missing function: status" 2 "$_run_status"
assert_eq "missing function: no call" "" "$(ls "$WORK/aws.args" 2>/dev/null)"
case "$(cat "$STDERR")" in
*people_function_name*) ;;
*) assert_eq "missing function: hint" "mentions people_function_name" "$(cat "$STDERR")" ;;
esac

# Confirmation lines.
run_people sh "$PEOPLE" enable ada
assert_eq "enable line" "enabled ada" "$(cat "$STDOUT")"
STUB_BODY='{"handle":"ada","address":"ada@example.org","created":true,"admin":true}' \
  run_people sh "$PEOPLE" add ada ada@example.net --admin
assert_eq "add created" 2 "$(wc -l <"$STDOUT" | tr -d ' ')"
case "$(cat "$STDOUT")" in
"created ada@example.org"*"ada@example.net"*) ;;
*) assert_eq "add output" "created ... recovery address" "$(cat "$STDOUT")" ;;
esac
STUB_BODY='{"handle":"ada","address":"ada@example.org","created":false,"admin":false}' \
  run_people sh "$PEOPLE" add ada ada@example.net
assert_eq "add updated" "updated ada@example.org" "$(sed -n 1p "$STDOUT")"
assert_eq "add updated sends no invitation" \
  "No new invitation was sent; ada@example.net is the recovery address." "$(sed -n 2p "$STDOUT")"

# Failures.
STUB_META='{"StatusCode":200,"FunctionError":"Unhandled"}' \
  STUB_BODY='{"errorMessage":"boom","errorType":"Error"}' run_people sh "$PEOPLE" enable ada
assert_eq "FunctionError: status" 1 "$_run_status"
assert_eq "FunctionError: stderr" "people.sh: Unhandled: boom" "$(cat "$STDERR")"
assert_eq "FunctionError: stdout" "" "$(cat "$STDOUT")"
STUB_BODY='{"error":{"code":"not_found","message":"No such person."}}' run_people sh "$PEOPLE" enable ada
assert_eq "error body: status" 1 "$_run_status"
assert_eq "error body: stderr" "people.sh: not_found: No such person." "$(cat "$STDERR")"
assert_eq "error body: stdout" "" "$(cat "$STDOUT")"
STUB_EXIT=255 STUB_META='' STUB_BODY='' run_people sh "$PEOPLE" enable ada
assert_eq "aws failure: status" 1 "$_run_status"
assert_eq "aws failure: no confirmation" "" "$(cat "$STDOUT")"
STUB_BODY='' run_people sh "$PEOPLE" enable ada
assert_eq "empty body: status" 1 "$_run_status"

# Usage errors never reach aws.
usage_error() {
  run_people sh "$PEOPLE" "$@"
  assert_eq "usage $*: status" 2 "$_run_status"
  assert_eq "usage $*: no call" "" "$(ls "$WORK/aws.args" 2>/dev/null)"
}
usage_error
usage_error frobnicate
usage_error list extra
usage_error enable
usage_error enable ada extra
usage_error add ada
usage_error add ada ada@example.org --bogus
usage_error add Ada ada@example.org
usage_error add ada not-an-email
usage_error enable Ada
usage_error enable 1ada
usage_error enable ada_b
usage_error enable aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
usage_error --function

# Preflight: a missing aws stops before anything runs.
_pre_status=0
env PATH="$WORK/jqonly" /bin/sh "$PEOPLE" --function fn list >"$STDOUT" 2>"$STDERR" || _pre_status=$?
assert_eq "no aws: status" 1 "$_pre_status"
case "$(cat "$STDERR")" in
*"aws is required"*) ;;
*) assert_eq "no aws: message" "aws is required" "$(cat "$STDERR")" ;;
esac

# list layout is the same at any width and never drops or reorders a field.
LIST_BODY="{\"people\":[
 {\"handle\":\"ada\",\"status\":\"active\",\"admin\":true,\"recovery_email\":\"ada@example.org\",\"mailbox\":true,\"mail_password\":\"$SECRET\"},
 {\"handle\":\"grace-hopper-the-long\",\"status\":\"invited\",\"admin\":false,\"recovery_email\":\"grace.hopper.with.a.very.long.address@example.org\",\"mailbox\":false},
 {\"handle\":\"nomail\",\"status\":\"disabled\",\"admin\":false,\"recovery_email\":null,\"mailbox\":true}]}"
for COLS in 40 80 140; do
  STUB_BODY="$LIST_BODY" run_people env COLUMNS="$COLS" sh "$PEOPLE" list
  assert_eq "list $COLS: status" 0 "$_run_status"
  cp "$STDOUT" "$WORK/list.$COLS"
done
assert_eq "list 40 = 80" "$(cat "$WORK/list.40")" "$(cat "$WORK/list.80")"
assert_eq "list 80 = 140" "$(cat "$WORK/list.80")" "$(cat "$WORK/list.140")"
assert_eq "list header" "HANDLE STATUS ADMIN MAILBOX RECOVERY" "$(sed -n 1p "$STDOUT" | tr -s ' ')"
assert_eq "list row 1" "ada active yes yes ada@example.org" "$(sed -n 2p "$STDOUT" | tr -s ' ')"
assert_eq "list row 2" \
  "grace-hopper-the-long invited no no grace.hopper.with.a.very.long.address@example.org" \
  "$(sed -n 3p "$STDOUT" | tr -s ' ')"
assert_eq "list row 3" "nomail disabled no yes -" "$(sed -n 4p "$STDOUT" | tr -s ' ')"
assert_eq "list rows" 4 "$(wc -l <"$STDOUT" | tr -d ' ')"
RECOVERY_AT="$(awk 'NR == 1 { print index($0, "RECOVERY") }' "$STDOUT")"
assert_eq "list recovery column row 1" "ada@example.org" "$(sed -n 2p "$STDOUT" | cut -c "$RECOVERY_AT"-)"
assert_eq "list recovery column row 3" "-" "$(sed -n 4p "$STDOUT" | cut -c "$RECOVERY_AT"-)"
EMPTY_BODY='{"people":[]}'
STUB_BODY="$EMPTY_BODY" run_people sh "$PEOPLE" list
assert_eq "empty list" "HANDLE STATUS ADMIN MAILBOX RECOVERY" "$(tr -s ' ' <"$STDOUT")"

# A mail password in a response never reaches the output.
for BODY in "$LIST_BODY" \
  "{\"handle\":\"ada\",\"address\":\"ada@example.org\",\"created\":true,\"admin\":false,\"password\":\"$SECRET\"}" \
  "{\"error\":{\"code\":\"x\",\"message\":\"m\"},\"password\":\"$SECRET\"}"; do
  for CMD in "list" "add ada ada@example.org" "enable ada"; do
    # shellcheck disable=SC2086
    STUB_BODY="$BODY" run_people sh "$PEOPLE" $CMD
    assert_eq "secret hidden ($CMD)" "" "$(cat "$STDOUT" "$STDERR" | grep -F "$SECRET" || true)"
  done
done
run_people sh "$PEOPLE" add ada ada@example.org --password "$SECRET"
assert_eq "password option refused" 2 "$_run_status"
assert_eq "password option echoed" "" "$(cat "$STDOUT" "$STDERR" | grep -F "$SECRET" || true)"

finish
