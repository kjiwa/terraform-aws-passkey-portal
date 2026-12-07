#!/bin/sh
# Manages people through the portal's people Lambda function, using the
# caller's AWS credentials and region.
#
#   ./people.sh [--function NAME] COMMAND [ARGS]
#
# NAME defaults to $PEOPLE_FUNCTION; take it from the people_function_name
# output. Commands:
#   list
#   add HANDLE RECOVERY_EMAIL [--admin]
#   resend HANDLE
#   reset HANDLE
#   disable HANDLE
#   enable HANDLE
#   grant-admin HANDLE
#   revoke-admin HANDLE
#   delete HANDLE
set -eu

readonly PROGRAM="${0##*/}"
readonly CONNECT_TIMEOUT=10
readonly READ_TIMEOUT=120
WORKDIR=""

_usage() {
  awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
}

_usage_error() {
  printf '%s: %s\n' "$PROGRAM" "$1" >&2
  _usage
  exit 2
}

_cleanup() {
  [ -z "$WORKDIR" ] || rm -rf "$WORKDIR"
}

_require_tools() {
  for _rt_tool in "$@"; do
    if ! command -v "$_rt_tool" >/dev/null 2>&1; then
      printf '%s: %s is required but not installed\n' "$PROGRAM" "$_rt_tool" >&2
      exit 1
    fi
  done
}

_check_handle() {
  if ! printf '%s\n' "$1" | grep -Eq '^[a-z][a-z0-9-]{0,30}$'; then
    _usage_error "invalid handle: a handle starts with a letter and has up to 31 lowercase letters, digits or hyphens"
  fi
}

_check_email() {
  if ! printf '%s\n' "$1" | grep -Eq '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'; then
    _usage_error "invalid recovery email: $1"
  fi
}

_handle_payload() {
  jq -cn --arg action "$1" --arg handle "$2" '{action: $action, args: {handle: $handle}}'
}

_add_payload() {
  jq -cn --arg handle "$1" --arg email "$2" --argjson admin "$3" '{action: "add", args: {handle: $handle, recovery_email: $email, admin: $admin}}'
}

# Prints the response body, or a failure on stderr and returns 1.
_invoke() {
  _invoke_out="$WORKDIR/response.json"
  _invoke_meta=$(aws lambda invoke --function-name "$1" \
    --cli-binary-format raw-in-base64-out \
    --cli-connect-timeout "$CONNECT_TIMEOUT" --cli-read-timeout "$READ_TIMEOUT" \
    --payload "$2" "$_invoke_out") || {
    printf '%s: aws lambda invoke failed\n' "$PROGRAM" >&2
    return 1
  }
  if ! jq -e . "$_invoke_out" >/dev/null 2>&1; then
    printf '%s: the function returned no JSON response\n' "$PROGRAM" >&2
    return 1
  fi
  _invoke_fe=$(printf '%s\n' "$_invoke_meta" | jq -r '.FunctionError // empty') || return 1
  if [ -n "$_invoke_fe" ]; then
    _invoke_msg=$(jq -r '.errorMessage // .errorType // "the function failed"' "$_invoke_out") || return 1
    printf '%s: %s: %s\n' "$PROGRAM" "$_invoke_fe" "$_invoke_msg" >&2
    return 1
  fi
  if jq -e '.error != null' "$_invoke_out" >/dev/null 2>&1; then
    _invoke_msg=$(jq -r '"\(.error.code // "error"): \(.error.message // "the request failed")"' "$_invoke_out") || return 1
    printf '%s: %s\n' "$PROGRAM" "$_invoke_msg" >&2
    return 1
  fi
  cat "$_invoke_out"
}

# Prints $1 followed by spaces up to width $2.
_pad() {
  _pad_text="$1"
  while [ "${#_pad_text}" -lt "$2" ]; do
    _pad_text="$_pad_text "
  done
  printf '%s' "$_pad_text"
}

_longer() {
  if [ "${#2}" -gt "$1" ]; then
    printf '%s\n' "${#2}"
  else
    printf '%s\n' "$1"
  fi
}

_print_list() {
  _pl_tab=$(printf '\t')
  _pl_rows=$(printf '%s\n' "$1" | jq -r '.people[] | [.handle, .status, (if .admin then "yes" else "no" end), (if .mailbox then "yes" else "no" end), (.recovery_email // "-")] | @tsv') || return 1
  _pl_rows="HANDLE${_pl_tab}STATUS${_pl_tab}ADMIN${_pl_tab}MAILBOX${_pl_tab}RECOVERY
$_pl_rows"
  _pl_w1=0
  _pl_w2=0
  _pl_w3=0
  _pl_w4=0
  while IFS="$_pl_tab" read -r _pl_a _pl_b _pl_c _pl_d _pl_e; do
    [ -n "$_pl_a" ] || continue
    _pl_w1=$(_longer "$_pl_w1" "$_pl_a")
    _pl_w2=$(_longer "$_pl_w2" "$_pl_b")
    _pl_w3=$(_longer "$_pl_w3" "$_pl_c")
    _pl_w4=$(_longer "$_pl_w4" "$_pl_d")
  done <<EOF
$_pl_rows
EOF
  while IFS="$_pl_tab" read -r _pl_a _pl_b _pl_c _pl_d _pl_e; do
    [ -n "$_pl_a" ] || continue
    printf '%s  %s  %s  %s  %s\n' "$(_pad "$_pl_a" "$_pl_w1")" "$(_pad "$_pl_b" "$_pl_w2")" \
      "$(_pad "$_pl_c" "$_pl_w3")" "$(_pad "$_pl_d" "$_pl_w4")" "$_pl_e"
  done <<EOF
$_pl_rows
EOF
}

# $1 is the response, $2 the payload that was sent.
_print_added() {
  _pa_address=$(printf '%s\n' "$1" | jq -r '.address') || return 1
  _pa_created=$(printf '%s\n' "$1" | jq -r '.created') || return 1
  _pa_email=$(printf '%s\n' "$2" | jq -r '.args.recovery_email') || return 1
  if [ "$_pa_created" = true ]; then
    printf 'created %s\n' "$_pa_address"
    printf 'The invitation went to %s. The person chooses a portal password there.\n' "$_pa_email"
  else
    printf 'updated %s\n' "$_pa_address"
    printf 'No new invitation was sent; %s is the recovery address.\n' "$_pa_email"
  fi
}

# Sets _parse_handle, _parse_email and _parse_admin from the arguments of add.
_parse_add() {
  _parse_handle=""
  _parse_email=""
  _parse_admin=false
  for _parse_arg in "$@"; do
    case "$_parse_arg" in
    --admin) _parse_admin=true ;;
    -*) _usage_error "unknown option: $_parse_arg" ;;
    *)
      if [ -z "$_parse_handle" ]; then
        _parse_handle="$_parse_arg"
      elif [ -z "$_parse_email" ]; then
        _parse_email="$_parse_arg"
      else
        _usage_error "add takes a handle and a recovery email"
      fi
      ;;
    esac
  done
  [ -n "$_parse_email" ] || _usage_error "add takes a handle and a recovery email"
  _check_handle "$_parse_handle"
  _check_email "$_parse_email"
}

# Prints the confirmation wording for a one-handle command.
_confirmation() {
  case "$1" in
  resend) printf '%s\n' "resent the invitation to" ;;
  reset) printf '%s\n' "reset the portal password of" ;;
  disable) printf '%s\n' "disabled" ;;
  enable) printf '%s\n' "enabled" ;;
  grant-admin) printf '%s\n' "granted administrator to" ;;
  revoke-admin) printf '%s\n' "revoked administrator from" ;;
  delete) printf '%s\n' "deleted" ;;
  *) _usage_error "unknown command: $1" ;;
  esac
}

# Prints the invoke payload for a command and its arguments.
_payload_for() {
  _pf_command="$1"
  shift
  case "$_pf_command" in
  list)
    [ "$#" -eq 0 ] || _usage_error "list takes no arguments"
    printf '%s\n' '{"action":"list","args":{}}'
    ;;
  add)
    _parse_add "$@"
    _add_payload "$_parse_handle" "$_parse_email" "$_parse_admin"
    ;;
  *)
    _confirmation "$_pf_command" >/dev/null
    [ "$#" -eq 1 ] || _usage_error "$_pf_command takes one handle"
    _check_handle "$1"
    _handle_payload "$(printf '%s' "$_pf_command" | tr '-' '_')" "$1"
    ;;
  esac
}

_report() {
  case "$1" in
  list) _print_list "$2" ;;
  add) _print_added "$2" "$4" ;;
  *) printf '%s %s\n' "$(_confirmation "$1")" "$3" ;;
  esac
}

main() {
  _main_function="${PEOPLE_FUNCTION:-}"
  if [ "${1:-}" = "--function" ]; then
    [ "$#" -ge 2 ] || _usage_error "--function needs a name"
    _main_function="$2"
    shift 2
  fi
  [ "$#" -ge 1 ] || _usage_error "a command is required"
  _main_command="$1"
  shift
  _main_handle="${1:-}"
  _main_payload=$(_payload_for "$_main_command" "$@") || exit "$?"
  [ -n "$_main_function" ] || _usage_error "a function name is required; pass --function or set PEOPLE_FUNCTION from the people_function_name output"

  _require_tools aws jq
  WORKDIR=$(mktemp -d "${TMPDIR:-/tmp}/people.XXXXXX")
  trap '_cleanup' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  _main_body=$(_invoke "$_main_function" "$_main_payload") || exit 1
  _report "$_main_command" "$_main_body" "$_main_handle" "$_main_payload"
}

main "$@"
