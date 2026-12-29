#!/usr/bin/env bash
# Installs bell for the rest of the job and puts it on the PATH: the binary of its release, or the npm package where the
# release holds none for this system, as no release up to 0.12.0 does.
set -euo pipefail

# shellcheck source=common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

SUPPORTED_SYSTEMS='linux-x64 linux-arm64 macos-x64 macos-arm64 windows-x64'

# The scripts that install the npm package with a Node.js of its own, at one commit of the public repository.
# RELEASING.md says how to renew the three lines.
INSTALL_SCRIPTS_COMMIT='79962f54220f30e0bcab839e4fc0ccac465b045e'
INSTALL_SH_SHA256='c5dc767238e27da3e96e118d808a1c7be4bcc229f9d5da26823402ff31481219'
INSTALL_PS1_SHA256='acb48c81b9e43d61e397516803462694b24cc74b5890f5db436dad5eae8670d4'

# Downloads $1 to the file $2. Returns 1 for a 404, and ends the step for every other status but 200.
download() {
  local status
  status="$(curl --silent --show-error --location --proto '=https' --proto-redir '=https' --connect-timeout 20 \
    --retry 3 --retry-all-errors --output "$2" --write-out '%{http_code}' "$1")" ||
    fail "The download of $1 failed; the line above says why."

  case "$status" in
    200) return 0 ;;
    404) return 1 ;;
    *) fail "The download of $1 failed with the status $status." ;;
  esac
}

# Downloads $1 to the file $2 and holds it to the SHA-256 $3.
download_verified() {
  download "$1" "$2" || fail "$1 does not exist."

  local actual
  actual="$(hash_sha256 "$2")"
  [ "$actual" = "$3" ] || fail "$1 has the SHA-256 $actual, not the expected $3. Nothing of it was installed."
}

assert_exact_version() {
  [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] ||
    fail "\"$1\" is no exact version of bell. Write one such as 0.12.0, without a leading v, or latest."
}

# The path as a program of the system reads it; the ones of Git Bash name no drive.
to_native_path() {
  if [ "$RUNNER_OS" = 'Windows' ]; then
    cygpath --windows "$1"
  else
    printf '%s\n' "$1"
  fi
}

install_binary() {
  printf 'Installing bell %s from its release, as %s.\n' "$version" "$archive_name"
  download_verified "$release_url/$archive_name" "$download_folder/$archive_name" "$1"

  if [ "$RUNNER_OS" = 'Windows' ]; then
    unzip -q "$download_folder/$archive_name" -d "$bin_folder"
  else
    tar -xzf "$download_folder/$archive_name" -C "$bin_folder"
  fi
}

install_npm_package() {
  printf 'Installing bell %s from npm, since %s.\n' "$version" "$1"
  local scripts_url="https://raw.githubusercontent.com/rattlebell/rattlebell/$INSTALL_SCRIPTS_COMMIT/apps/cli"
  local installer

  if [ "$RUNNER_OS" = 'Windows' ]; then
    download_verified "$scripts_url/install.ps1" "$download_folder/install.ps1" "$INSTALL_PS1_SHA256"
    installer=(powershell -NoProfile -ExecutionPolicy Bypass -File "$(to_native_path "$download_folder/install.ps1")")
  else
    download_verified "$scripts_url/install.sh" "$download_folder/install.sh" "$INSTALL_SH_SHA256"
    installer=(sh "$download_folder/install.sh")
  fi

  # Both variables point into the folder of this install for this call alone. With its commands on the PATH, the script
  # does not ask the reader of the log to add them.
  RATTLEBELL_HOME="$(to_native_path "$install_folder")" \
    RATTLEBELL_BIN_DIR="$(to_native_path "$bin_folder")" \
    PATH="$bin_folder:$PATH" \
    "${installer[@]}" "$version" ||
    fail "The install script of bell $version failed; the lines above say why."
}

system="$(find_system)"

case " $SUPPORTED_SYSTEMS " in
  *" $system "*) ;;
  *) fail "bell has no build for this runner, $system. It runs on ${SUPPORTED_SYSTEMS// /, }." ;;
esac

if [ "$SETUP_BELL_VERSION" != 'latest' ]; then
  assert_exact_version "$SETUP_BELL_VERSION"
fi

if [ "$RUNNER_OS" = 'Windows' ]; then
  temp_folder="$(cygpath --unix "$RUNNER_TEMP")"
else
  temp_folder="$RUNNER_TEMP"
fi

# A folder of its own for each call, so a second one in the same job replaces no bell that runs.
install_folder="$(mktemp -d "$temp_folder/setup-bell.XXXXXX")"
bin_folder="$install_folder/bin"
download_folder="$install_folder/download"
mkdir "$bin_folder" "$download_folder"

download "https://registry.npmjs.org/rattlebell/$SETUP_BELL_VERSION" "$download_folder/manifest.json" ||
  fail "There is no bell $SETUP_BELL_VERSION. https://www.npmjs.com/package/rattlebell?activeTab=versions lists every version."
version="$(read_json '.version' "$download_folder/manifest.json")"
assert_exact_version "$version"

release_url="https://github.com/rattlebell/rattlebell/releases/download/cli-v$version"
archive_name="bell-$system.tar.gz"

if [ "$RUNNER_OS" = 'Windows' ]; then
  archive_name="bell-$system.zip"
fi

if download "$release_url/SHA256SUMS" "$download_folder/SHA256SUMS"; then
  checksum="$(awk -v name="$archive_name" '$2 == name { print $1 }' "$download_folder/SHA256SUMS")"

  if [ -n "$checksum" ]; then
    install_binary "$checksum"
  else
    install_npm_package "its release holds no $archive_name"
  fi
else
  install_npm_package 'its release holds no binaries'
fi

printed_version="$("$bin_folder/bell" --version)" || fail "bell $version does not start on this runner; the lines above say why."
[ "$printed_version" = "$version" ] || fail "bell $version was installed, but the command says it is \"$printed_version\"."

rm -rf "$download_folder"
to_native_path "$bin_folder" >>"$GITHUB_PATH"
write_output version "$version"
