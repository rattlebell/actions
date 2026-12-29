#!/usr/bin/env bash
# Writes the paths and the keys of the caches as outputs. A cache without a key is off. What cannot be cached gets a
# warning and no key, because bell works without a cache.
set -euo pipefail

# shellcheck source=common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

assert_boolean() {
  case "$2" in
    true | false) ;;
    *) fail "The input $1 is true or false, not \"$2\"." ;;
  esac
}

# Prints the RATTLEBELL_HOME of the later steps, or .rattlebell in the home folder of the user, as bell does.
find_home() {
  local user_home="$HOME"

  if [ "$RUNNER_OS" = 'Windows' ]; then
    user_home="$USERPROFILE"
  fi

  local home="${RATTLEBELL_HOME-$user_home/.rattlebell}"

  if [ "$RUNNER_OS" = 'Windows' ]; then
    home=${home//\\//}
  fi

  printf '%s\n' "$home"
}

is_absolute() {
  if [ "$RUNNER_OS" = 'Windows' ]; then
    [[ "$1" =~ ^[A-Za-z]:/ ]]
  else
    [[ "$1" == /* ]]
  fi
}

# Whether actions/cache takes the path as it stands: it reads its input as lines of patterns, and refuses . and ..
is_plain_path() {
  case "$1/" in
    *[*?[\\]* | *$'\n'* | *$'\r'* | */./* | */../*) return 1 ;;
  esac
}

assert_boolean cache "$SETUP_BELL_CACHE"
assert_boolean cache-toolchain "$SETUP_BELL_CACHE_TOOLCHAIN"

if [ "$SETUP_BELL_CACHE" = 'false' ] && [ "$SETUP_BELL_CACHE_TOOLCHAIN" = 'false' ]; then
  exit 0
fi

project_folder="${SETUP_BELL_WORKING_DIRECTORY:-.}"

if ! cd -- "$project_folder" 2>/dev/null || [ ! -f rattlebell.lock ]; then
  warn "Nothing is cached, since \"$project_folder\" holds no rattlebell.lock. Check the repository out before this step and name the folder of the project as working-directory, or set cache to false."
  exit 0
fi

home="$(find_home)"

# bell counts a relative path from the folder each command runs in, which this step cannot know.
if ! is_absolute "$home"; then
  warn "Nothing is cached, since RATTLEBELL_HOME is \"$home\" and no absolute path."
  exit 0
fi

if ! is_plain_path "$home"; then
  warn "Nothing is cached, since actions/cache cannot take the path of RATTLEBELL_HOME, \"$home\", as it stands."
  exit 0
fi

system="$(find_system)"

if [ "$SETUP_BELL_CACHE" = 'true' ]; then
  lockfile_hash="$(hash_sha256 rattlebell.lock)"
  write_output store-path "$home/store"
  write_output store-key "rattlebell-store-$system-$lockfile_hash"
  # The store holds each version of a package on its own, so an older one saves the download of what stayed.
  write_output store-restore-key "rattlebell-store-$system-"
fi

if [ "$SETUP_BELL_CACHE_TOOLCHAIN" = 'true' ]; then
  toolchains="$(read_json 'select(.toolchain) | [.toolchain, .macToolchain] | tojson' rattlebell.lock)" || toolchains=''

  if [ -n "$toolchains" ]; then
    toolchains_hash="$(printf '%s' "$toolchains" | hash_sha256)"
    write_output toolchain-path "$home/compilers"
    write_output toolchain-key "rattlebell-toolchain-$system-$toolchains_hash"
  else
    warn 'The toolchain is not cached, since rattlebell.lock names none. Pin one with bell toolchain install.'
  fi
fi
