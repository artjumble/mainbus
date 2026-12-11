# Spike: npm packaging of Mainbus (#149)

Proves the approach from the #127 report (`docs/investigations/2026-11-19-127-investigate-making-mainbus-installable-a.md`): a `mainbus` launcher package that depends on a per-platform `@mainbus/<os>-<arch>` package holding the built app as one archive. The launcher extracts it into `<home>/app/<version>`.

Nothing was published to npm. Every `npm i -g` used `--prefix` and `--cache` folders in a scratch directory and `--offline`, from local tarballs.

Spike code: `packaging/spike/` (throwaway; `README.md` there says how to rerun it).

## Setup

- Windows 11, AMD Ryzen 9 7900X3D, H: is ReFS. Defender real-time protection was **on**, and the numbers include it.
- Node 24.13.0, npm 11.6.2, electron-builder (repo version) with Electron 45.2.0 (`electron-builder --win dir`).
- Archives made with `C:\Windows\System32\tar.exe` (bsdtar 3.8.9): `-a -cf app.zip` and `-czf app.tar.gz`.
- Two builds: `dist/win-unpacked` (current `electron-builder.yml`, which already excludes the SDK's bundled `claude` since #143) and a with-claude build from `packaging/spike/electron-builder.with-claude.yml`, which is the same config without that exclusion. The with-claude build really contains `claude-agent-sdk-win32-x64/claude.exe` (it is 287 MB larger).
- Medians of 3 runs, each with a fresh prefix, cache and home. "Install" is `npm i -g <launcher.tgz>`; "extract" is the launcher's `tar.exe -xf` into the home (the first run of the launcher; it also SHA-256s the archive, not included in extract).

## Measurements

| variant | format | unpacked MB | archive MB | platform .tgz MB | installed MB | extracted MB | install s | extract s |
|---|---|---|---|---|---|---|---|---|
| without claude (ships) | zip | 449.2 | 169.8 | 169.5 | 169.8 | 449.2 | 2.3 | 0.8 |
| without claude (ships) | tar.gz | 449.2 | 169.8 | 169.5 | 169.8 | 449.2 | 2.3 | 0.9 |
| with claude | zip | 736.6 | 299.8 | 299.3 | 299.8 | 736.6 | 3.5 | 1.4 |
| with claude | tar.gz | 736.6 | 299.7 | 299.3 | 299.7 | 736.6 | 2.8 | 1.3 |

(Installed = size of the global `node_modules` after install; the archive stays there. Extracted = the copy in `<home>/app/<version>`. So disk use after the first run is about 619 MB without claude: 170 MB archive + 449 MB extracted.)

- **Bundled claude:** excluding it saves about 130 MB in the tarball (299 to 170 MB) and 287 MB unpacked. #143's exclusion is worth keeping.
- **Install and extraction are fast** with the approach: about 2 s to install, under 1 s to extract. The first-run extraction is not a problem.
- The launcher package is 1.3 KB, with no install scripts.

## Does it install and launch?

Yes. `npm i -g ./mainbus-0.0.0-spike.0.tgz` installs the launcher, and npm resolves its `optionalDependencies` entry `"@mainbus/win32-x64": "file:<absolute .tgz>"` into `node_modules/mainbus/node_modules/@mainbus/win32-x64` (no fallback needed). Running the installed `mainbus.cmd` with a temporary `MAINBUS_HOME` extracted the archive to `<home>/app/0.0.0-spike.0/` and started `Mainbus.exe`. The process stayed alive and created `<home>/mainbus.db`, for both formats. The app was then killed.

Stronger check: `MAINBUS_E2E_PACKAGED=<extracted Mainbus.exe> pnpm exec playwright test e2e/packaged.spec.ts` against the tar.gz copy the npm-installed launcher extracted: 2 passed (no SDK binaries in the package; a scripted agent runs through a ticket), 2 skipped (sandbox and CLI tests, which need a different setup).

Not tested here: npm choosing `@mainbus/win32-x64` by `os`/`cpu` from a real registry (needs one). The spike used `file:` specs. That is left to ticket 8's CI smoke test.

## Archive format decision: tar.gz

Size, install time and extraction time are the same for both formats within noise (the `.tgz` sizes are identical to 0.1 MB: an archive that is already compressed gains nothing more from npm's gzip). So the choice rests on other points:

- Every target has a tar that reads tar.gz: Windows 10 1803+ ships `System32\tar.exe` (bsdtar), macOS has bsdtar, and Linux has GNU tar. GNU tar cannot read zip, and Linux has no `unzip` by default.
- tar.gz keeps symlinks and modes natively. zip keeps them only with tools that support the extra fields.
- Node's `zlib` could read it in pure JS if we later want no dependence on OS tools.
- Zip's advantage is that #145's signed Mac release is already a `ditto` zip. Re-archiving it as tar.gz on the Mac CI is simple; it must be created from the signed `.app` on the Mac runner to keep the signature, and extraction must preserve symlinks and modes (bsdtar does by default; GNU tar needs no flags as non-root for symlinks, but `-p` for modes).

**Chosen: tar.gz**, named `app.tar.gz` in each platform package.

## macOS: `.app` through `npm pack` (not tested)

No Mac was used, per the instruction. The report's assumption is recorded as is: `npm pack` does not keep an unpacked `.app`'s symlinks (such as `Versions/Current` in the Electron frameworks) or file modes, so the code signature breaks. That is why the app ships as an archive.

The exact check for the user's Mac checks in #256:

1. Unzip the signed Mac zip from the draft release: `ditto -x -k Mainbus-*.zip /tmp/mb-src`.
2. Baseline: `codesign --verify --deep --strict --verbose=2 /tmp/mb-src/Mainbus.app` and `find /tmp/mb-src/Mainbus.app -type l | wc -l`.
3. Make a folder with `Mainbus.app` and a `package.json` `{"name":"@mainbus/darwin-arm64","version":"0.0.0-spike.0","os":["darwin"],"cpu":["arm64"]}`, and run `npm pack` in it.
4. `npm i -g ./mainbus-darwin-arm64-0.0.0-spike.0.tgz --prefix /tmp/mb-npm`.
5. On `/tmp/mb-npm/lib/node_modules/@mainbus/darwin-arm64/Mainbus.app`, repeat the codesign verify and symlink count. Also `ls -l "Contents/Frameworks/Electron Framework.framework"` and check `Contents/MacOS/Mainbus` is still executable. Expected: symlinks missing or turned into copies, and codesign fails.
6. Control: put the chosen archive (tar.gz of the signed `.app`) in a package, pack and install it the same way, extract it with `tar -xzf`, and run codesign again. It should pass.
7. Clean up: `npm uninstall -g --prefix /tmp/mb-npm @mainbus/darwin-arm64`.

## Notes for later tickets

- Call `%SystemRoot%\System32\tar.exe` by its full path on Windows. Git Bash's GNU tar comes first on `PATH` and cannot read zip.
- Node 24 refuses to spawn a `.cmd` file without `shell: true`.
- Strip `npm_config_*` variables inherited from pnpm when spawning npm, or npm prints "Unknown env config" warnings.
- Extract to `<version>.tmp` and rename, so a killed extraction never looks complete. The launcher hashes the archive first (about the same cost as reading it once); the hash time is not in the table.
- Defender real-time scanning was on, so these times are not best-case. Run on a clean machine later if the numbers matter.
