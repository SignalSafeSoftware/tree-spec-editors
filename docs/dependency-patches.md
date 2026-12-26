# Temporary build dependency patch

The tree-spec-editors maintainers should review [picomatch 4.0.7](https://github.com/advisories/GHSA-xf29-59h2-f9gj) by 2027-01-02 or when a supported fix ships, whichever comes first. Keep CVE-2026-138148 visible and the existing path restrictions enabled. The standalone npm Editor showcase does not inherit these resolutions.

The Yarn root backports the two globstar changes in [upstream #202](https://github.com/micromatch/picomatch/pull/202) at `1470a59e4e6c3bc3c1d04f98c9ab032837107baa` to both parser paths. Only the diff context changed. The registry archive has integrity `sha512-qcJu88Q2IWqJsDD529JKMdwGm/dvInW4HvQnRwiH9JtihJvzGOscDtHE3x1pBKeUOTysQ8kVmLnJ2kJu7yhcGA==`. The [patch](../.yarn/patches/picomatch-npm-4.0.7-2906b103fe.patch) has SHA-256 `f10928d999fcb91a16f3151aaee3e1afad14278371c3db2e6a071a666368aa49`.

Compare clean installs for both entry points with fast paths on and off. Verify globstars match line breaks while dotfiles, depth and extension filters keep working. Inspect every resolved copy. Remove the two resolutions, diff and temporary audit handling together after verifying the official fix. Regenerate the lock, recheck audit identities and rerun repository checks, including release profile verification. If the backport fails, keep releases blocked.
