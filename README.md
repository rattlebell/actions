# rattlebell actions

The GitHub Actions of [rattlebell](https://rattlebell.com), the package manager and registry of the language Rattle.

| Action                             | What it does                                                        |
| ---------------------------------- | ------------------------------------------------------------------- |
| [setup-bell](setup-bell/README.md) | Installs `bell` on the runner and caches the packages it downloads. |

No version is released yet. Until then, put the full SHA of a commit of `main` in place of `<commit>`.

This workflow installs, builds, tests, and proves a package on every push and pull request:

```yaml
name: Package

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  package:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: rattlebell/actions/setup-bell@<commit>
      - run: bell install
      - run: bell build
      - run: bell test
      - run: bell check
```

`bell check`, `bell test`, and `bell publish` need no action of their own. How to publish from a workflow is explained in [CI](https://rattlebell.com/docs/ci) and [Trusted publishing](https://rattlebell.com/docs/trusted-publishing).

## Versions

All actions share the tags of this repository, see [Releasing](RELEASING.md).

## Security

Report a vulnerability as [SECURITY.md](SECURITY.md) says, not in a public issue.

## License

[Apache 2.0](LICENSE)
