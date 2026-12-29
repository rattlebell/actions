# setup-bell

Installs `bell`, the package manager of the language Rattle, on the runner, puts it on the `PATH`, and restores and saves the cache of its packages.

```yaml
steps:
  - uses: actions/checkout@v7
  - uses: rattlebell/actions/setup-bell@<commit>
  - run: bell install
```

No version is released yet. Until then, put the full SHA of a commit of `main` in place of `<commit>`.

The action needs no Node.js, no token, and no secret. Check the repository out before it, since the cache reads `rattlebell.lock`.

## Inputs

| Input               | Default  | What it sets                                                                                                 |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `version`           | `latest` | The version of `bell`: an exact one such as `0.12.0`, or `latest`, the newest on npm.                        |
| `cache`             | `true`   | Whether to cache the packages `bell` downloads. See [The cache](#the-cache).                                 |
| `cache-toolchain`   | `false`  | Whether to cache the Rattle compiler too. See [The toolchain](#the-toolchain).                               |
| `working-directory` | `.`      | The folder that holds `rattlebell.lock`, relative to the root of the repository. It is read for the cache alone. |

`rattlebell.json` names no version of `bell`. To run the same one every time, name it as `version`.

This caches a project in the folder `app` and pins `bell`:

```yaml
- uses: rattlebell/actions/setup-bell@<commit>
  with:
    version: 0.12.0
    working-directory: app
- run: bell install
  working-directory: app
```

## Outputs

| Output      | What it holds                                                                          |
| ----------- | -------------------------------------------------------------------------------------- |
| `version`   | The version that was installed, such as `0.12.0`.                                      |
| `cache-hit` | `true` when the packages were restored for exactly this `rattlebell.lock`, else `false`. |

## Runners

The action runs on Linux and macOS on x86-64 and arm64, and on Windows on x86-64. Which of them run the Rattle compiler, which `bell build` and `bell check` need, is explained in [Building](https://rattlebell.com/docs/building#where-the-compiler-runs).

## What it installs

The release of `bell` on GitHub holds one file for each system. The action takes that file and compares it with the `SHA256SUMS` of the release.

A release without a file for the system, as every one up to 0.12.0, comes from npm. The action then runs the [install script](https://github.com/rattlebell/rattlebell/blob/main/apps/cli/install.sh) of rattlebell, or its [counterpart for Windows](https://github.com/rattlebell/rattlebell/blob/main/apps/cli/install.ps1), at a commit and a SHA-256 this repository pins. The script brings a Node.js for `bell` alone and checks it and the package. The Node.js of your workflow stays as it is.

The log says which of the two it was. Either way `bell`, `b`, and `rattlebell` are on the `PATH` of the later steps, until the job ends.

## The cache

With `cache`, the action restores the folder `store` in `RATTLEBELL_HOME`, by default `~/.rattlebell/store`, and saves it when the job succeeds. The key is the system and the hash of `rattlebell.lock`. When the lockfile changed, the newest cache of the system is restored instead, and `bell install` downloads what it lacks.

The action never caches the whole of `RATTLEBELL_HOME`, because the folder also holds `credentials.json`, the token of a `bell login`.

`bell` takes a restored package as it stands; see [Caching the store](https://rattlebell.com/docs/ci#caching-the-store).

### The toolchain

`bell build` and `bell check` download the Rattle compiler the project pins. With `cache-toolchain`, the action caches it too, the folder `compilers` in `RATTLEBELL_HOME`. The key is the system and the toolchain in `rattlebell.lock`, so other changes of the lockfile keep it.

With the proof kit that `bell check` needs, the folder takes about 3.3 GB before compression. That counts toward the cache storage of your repository, 10 GB by default. It is worth it when `bell check` runs often and few other caches need the room. For a job that only runs `bell install`, leave it off.

Switch it on only in the job that runs `bell check`. GitHub never changes a saved cache, so a job that only builds would save it without the proof kit, and `bell check` would download the kit on every run. To start anew, delete the cache under Actions, Caches in your repository.

## When it fails

| Message                                               | What to do                                                                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `bell has no build for this runner`                   | Take one of the [runners](#runners) above.                                                                                            |
| `This runner lacks …`                                 | Take an image that brings the commands named below the table, or install them in a step before.                                       |
| `is no exact version of bell`                         | Write the version as npm does, such as `0.12.0`, without a `v` and without a range.                                                   |
| `There is no bell`                                    | Pick a version from the [list on npm](https://www.npmjs.com/package/rattlebell?activeTab=versions).                                   |
| `The download of … failed`                            | npm or GitHub did not answer as it should. Run the job again.                                                                         |
| `has the SHA-256 …, not the expected`                 | Run the job again. When it stays, do not work around it: [report it](../SECURITY.md).                                                 |
| `The install script of bell … failed`                 | The lines above it say why. When a download failed, run the job again.                                                                |
| `does not start on this runner`                       | In a container, take an image with glibc 2.28 or newer and libstdc++, so not Alpine.                                                  |
| `Nothing is cached, since … holds no rattlebell.lock` | A warning; `bell` is installed. Check the repository out first, set `working-directory`, or switch the cache off with `cache: false`. |
| `Nothing is cached, since … RATTLEBELL_HOME`          | A warning; `bell` is installed. Set `RATTLEBELL_HOME` to an absolute path without a wildcard, `.`, or `..`.                           |
| `The cache may not be restored, since …`              | A warning. On a runner of your own, give the folder it names to the user the runner works as.                                         |
| `The toolchain is not cached, since …`                | A warning. Run `bell toolchain install` on your machine and commit `rattlebell.json` and `rattlebell.lock`.                           |

In a container, the image has to bring `bash`, `curl`, `jq`, `openssl`, and `tar`.
