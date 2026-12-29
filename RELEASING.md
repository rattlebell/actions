# Releasing

All actions share the tags of this repository. A release has two:

- `v1.0.0` names one commit for good. Never move or delete such a tag: a workflow that names it relies on it. A fault gets a new release.
- `v1` names the newest release of the first major version and moves with each one. Most workflows name it, so moving it is what brings a release to its users.

The number follows what a workflow notices, over all actions together:

- the third for a fix;
- the second for a new action, input, or output;
- the first when a workflow may have to change, such as for an input that goes away, a default that changes, or a runner that is no longer supported. `v2` then starts beside `v1`, which stays where it is.

## Before the first release

Until `v1` exists, the examples name a commit. In a pull request, put `v1` in place of each `<commit>` in `README.md` and `setup-bell/README.md`, and delete the line `No version is released yet` in both. Merge it right before the tags, since the examples work only with them.

## 1. Renew the install scripts

`setup-bell/install.sh` installs the npm package through the install scripts of `rattlebell/rattlebell`, at the commit and the SHA-256 it pins. The scripts pin the Node.js that runs `bell`, so renew them before each release. This prints the newest commit and the two hashes:

```sh
commit="$(git ls-remote https://github.com/rattlebell/rattlebell.git refs/heads/main | cut -f 1)"
echo "$commit"
for script in install.sh install.ps1; do
  curl -fsSL "https://raw.githubusercontent.com/rattlebell/rattlebell/$commit/apps/cli/$script" | openssl dgst -sha256
done
```

Read what changed in both scripts since the pinned commit. Then put the three values into `INSTALL_SCRIPTS_COMMIT`, `INSTALL_SH_SHA256`, and `INSTALL_PS1_SHA256`, and merge them through a pull request.

## 2. Check main

The workflows `Lint` and `setup-bell` have to pass on the commit of `main` you release.

## 3. Tag

On `main`, with the number of the release in place of `1.0.0`:

```sh
git switch main
git pull --ff-only
git tag v1.0.0
git push origin v1.0.0
gh release create v1.0.0 --verify-tag --generate-notes
```

Then move `v1`, which brings the release to every workflow that names it:

```sh
git tag --force v1 v1.0.0
git push --force origin refs/tags/v1
```

Make no release on GitHub for `v1` itself, since a release can hold its tag in place.
