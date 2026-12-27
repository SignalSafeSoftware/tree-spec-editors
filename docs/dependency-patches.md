# Temporary build dependency patch

The tree-spec-editors maintainers should review [picomatch 4.0.7](https://github.com/advisories/GHSA-xf29-59h2-f9gj) by 2027-01-02 or when a supported fix ships, whichever comes first. Keep CVE-2026-138148 visible and the existing path restrictions enabled.

The Yarn root backports the two globstar changes in [upstream #202](https://github.com/micromatch/picomatch/pull/202) at `1470a59e4e6c3bc3c1d04f98c9ab032837107baa` to both parser paths. Only the diff context changed. The registry archive has integrity `sha512-qcJu88Q2IWqJsDD529JKMdwGm/dvInW4HvQnRwiH9JtihJvzGOscDtHE3x1pBKeUOTysQ8kVmLnJ2kJu7yhcGA==`. The [patch](../.yarn/patches/picomatch-npm-4.0.7-2906b103fe.patch) has SHA-256 `f10928d999fcb91a16f3151aaee3e1afad14278371c3db2e6a071a666368aa49`.

CI checks the Yarn descriptors, resolutions, archive checksums and installed matcher code. Keep the original package identity in every audit. The reviewed change covers the installed library. Continue rejecting line terminators in build paths because tools can embed their own matcher code.

A Sonar Safe review applies only to the verified development paths at the recorded revision. Reopen it if the evidence changes or expires. A matching version alone cannot prove that the patch is installed. Artifact qualification requires a fresh independent review for the exact analysis and source inputs. The publication hold remains in force.

Compare clean installs for both entry points with fast paths on and off. Verify globstars match line breaks while dotfiles, depth and extension filters keep working. Inspect every resolved copy. Remove the two resolutions, diff and temporary audit handling together after verifying the official fix. Regenerate the lock, recheck audit identities and rerun repository checks, including release profile verification. If the backport fails, keep releases blocked.

## Isolated npm fixtures

The standalone builds consume a temporary archive of the patched Yarn installation. This keeps the same parser as the workspace and avoids fetching another implementation from Git. Both the root registry identity and the fixture locks remain audited. Before running the fixture installs, use Node 24 and npm 11.21.2 at the repository root.

```sh
umask 022
yarn install --immutable --mode=skip-build
mkdir -p artifacts
npm pack ./node_modules/picomatch --ignore-scripts --pack-destination artifacts
node --test tests/audit-dependencies.test.mjs
```

The fixture check pins the path, version and SHA-512 and rejects extra copies. Keep the generated archive out of Git. If integrity fails, check the clean install and package manager versions before changing any pins. When a fixed registry version is available, remove the temporary dev dependency, packing step and fixture assertion together. Regenerate the locks and repeat the matcher, audit and browser checks.

The two temporary React 18 installs still use the [upstream merge of #202](https://github.com/micromatch/picomatch/commit/838c9d791cbd0e7c92e858f71ae38f6597416c09) with its own URL and integrity pin. Retire that override on the same schedule.

The [upstream license](picomatch-LICENSE.txt) accompanies the source patch.
