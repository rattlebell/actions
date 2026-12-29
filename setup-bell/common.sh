# shellcheck shell=bash
# What the scripts of this action share. They stay within bash 3.2, the one macOS carries.

# Prints a workflow command. A line break in the text would end it and could start another one.
annotate() {
  local text="$2"
  text=${text//\%/%25}
  text=${text//$'\r'/%0D}
  text=${text//$'\n'/%0A}
  printf '::%s title=setup-bell::%s\n' "$1" "$text" >&2
}

warn() {
  annotate warning "$1"
}

fail() {
  annotate error "$1"
  exit 1
}

# The system of the runner as the releases of bell name it, such as linux-x64.
get_system_name() {
  printf '%s-%s\n' "$RUNNER_OS" "$RUNNER_ARCH" | tr '[:upper:]' '[:lower:]'
}

# Prints what the jq filter $1 finds in the file $2, without the CR jq ends its lines with on Windows.
read_json() {
  jq --raw-output "$1" "$2" | tr -d '\r'
}

# Prints the SHA-256 of the file $1, or of stdin without one.
hash_sha256() {
  openssl dgst -sha256 -r "$@" | cut -d ' ' -f 1
}

write_output() {
  printf '%s=%s\n' "$1" "$2" >>"$GITHUB_OUTPUT"
}
