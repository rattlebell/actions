#!/usr/bin/env bash
# Writes the paths and the keys of the caches as outputs, and readies the folders that stand for a restore. A cache
# without a key is off. What cannot be cached gets a warning and no key, because bell works without a cache.
set -euo pipefail

# shellcheck source=common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

validate_boolean() {
  case "$2" in
    true | false) ;;
    *) fail "The input $1 is true or false, not \"$2\"." ;;
  esac
}

# Whether actions/cache takes the path as it stands: it reads its input as lines of patterns, and refuses . and ..
is_plain_path() {
  case "$1/" in
    *[*?[\\]* | *$'\n'* | *$'\r'* | */./* | */../*) return 1 ;;
  esac
}

# bell takes the write rights from what it stores, and a restore replaces no file in a folder without them. Such a folder
# stands after an earlier call in the same job, or on a runner that keeps it between jobs.
make_writable() {
  if [ -d "$1" ]; then
    chmod -R u+w "$1" || warn "The cache may not be restored, since \"$1\" holds files of another user."
  fi
}

validate_boolean cache "$SETUP_BELL_CACHE"
validate_boolean cache-toolchain "$SETUP_BELL_CACHE_TOOLCHAIN"

if [ "$SETUP_BELL_CACHE" = 'false' ] && [ "$SETUP_BELL_CACHE_TOOLCHAIN" = 'false' ]; then
  exit 0
fi

project_folder="${SETUP_BELL_WORKING_DIRECTORY:-.}"

if ! cd -- "$project_folder" 2>/dev/null || [ ! -f rattlebell.lock ]; then
  warn "Nothing is cached, since \"$project_folder\" holds no rattlebell.lock. Check the repository out before this step and name the folder of the project as working-directory, or set cache to false."
  exit 0
fi

# The home of the later steps: RATTLEBELL_HOME, or .rattlebell in the home folder of the user, as bell reads it.
if [ "$RUNNER_OS" = 'Windows' ]; then
  bell_home="${RATTLEBELL_HOME-$USERPROFILE/.rattlebell}"
  bell_home=${bell_home//\\//}
  absolute_path='^[A-Za-z]:/'
else
  bell_home="${RATTLEBELL_HOME-$HOME/.rattlebell}"
  absolute_path='^/'
fi

# bell counts a relative path from the folder each command runs in, which this step cannot know.
if ! [[ "$bell_home" =~ $absolute_path ]]; then
  warn "Nothing is cached, since RATTLEBELL_HOME is \"$bell_home\" and no absolute path."
  exit 0
fi

if ! is_plain_path "$bell_home"; then
  warn "Nothing is cached, since actions/cache cannot take the path of RATTLEBELL_HOME, \"$bell_home\", as it stands."
  exit 0
fi

system="$(get_system_name)"

if [ "$SETUP_BELL_CACHE" = 'true' ]; then
  make_writable "$bell_home/store"
  lockfile_hash="$(hash_sha256 rattlebell.lock)"
  write_output store-path "$bell_home/store"
  write_output store-key "rattlebell-store-$system-$lockfile_hash"
  # The store holds each version of a package on its own, so an older one saves the download of what stayed.
  write_output store-restore-key "rattlebell-store-$system-"
fi

if [ "$SETUP_BELL_CACHE_TOOLCHAIN" = 'true' ]; then
  toolchains="$(read_json 'select(.toolchain) | [.toolchain, .macToolchain] | tojson' rattlebell.lock)" || toolchains=''

  if [ -n "$toolchains" ]; then
    make_writable "$bell_home/compilers"
    toolchains_hash="$(printf '%s' "$toolchains" | hash_sha256)"
    write_output toolchain-path "$bell_home/compilers"
    # Without a restore key: another toolchain is of no use here, and its gigabytes would be saved with the new one.
    write_output toolchain-key "rattlebell-toolchain-$system-$toolchains_hash"
  else
    warn 'The toolchain is not cached, since rattlebell.lock is no JSON or names none. Pin one with bell toolchain install.'
  fi
fi
