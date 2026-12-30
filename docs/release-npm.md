# The npm packages

For maintainers. The **npm packages** workflow (`.github/workflows/npm-packages.yml`) builds what `npm i -g @artjumble/mainbus` installs. It doesn't publish anything: the **Release** workflow calls it and publishes (see [release.md](release.md)).

## What it builds

- `@artjumble/mainbus-win32-x64`, `@artjumble/mainbus-darwin-arm64` and `@artjumble/mainbus-linux-x64`: each holds the built app as one `app.tar.gz`, with Electron's and Chromium's license files in it (on macOS inside `Mainbus.app/Contents/Resources`). No install scripts.
- `@artjumble/mainbus`: the launcher and the CLI, with each archive's SHA-256 pinned in its `package.json`.

The jobs: `platform` builds and packs each platform package on its own OS, `launcher` packs `@artjumble/mainbus`, `assets` makes the GitHub release's files out of the packed tarballs (`mainbus-app-<os>-<arch>.tar.gz` and `SHASUMS256.txt`), and `smoke` installs both from a local registry on a clean runner, launches the app and checks that the installed CLI reaches it. Every package also passes `npm publish --dry-run`. Sizes are in each job's summary.

Artifacts: `npm-package-<os>-<arch>` and `npm-package-mainbus` hold the tarballs; `npm-meta-<os>-<arch>` holds the `package.json`, `meta.json` (sizes and hash) and `app.tar.gz.sha256`. `release-assets` holds the release's files; with `installers`, `mac-installers` holds the dmg and zip.

## When it runs

- By hand: **Actions > npm packages > Run workflow**. `sign` is on by default.
- From the Release workflow (`workflow_call`), with `sign` and `installers` on.
- On a pull request that changes the packaging. The Mac app is then ad-hoc signed and no secrets are used.

## Signing

| Platform | Signing |
| --- | --- |
| macOS | With `sign`: Developer ID and notarized, with the secrets of the `release` environment (see [release-macos.md](release-macos.md)). Without it: ad-hoc. |
| Windows | **Unsigned.** There is no code-signing certificate or signing service, so antivirus software may flag `Mainbus.exe`. |
| Linux | None. |

## Linux sandbox

The app unpacked into a user's data home has no SUID `chrome-sandbox` and no AppArmor profile. Where unprivileged user namespaces are restricted (on Ubuntu 24.04, for example), it doesn't start until the user lifts the restriction:

```sh
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
```

The smoke test does this. The deb installs an AppArmor profile and needs no such step.

## Running it locally

```sh
pnpm build
pnpm exec electron-builder --win dir --publish never   # or --mac dir --arm64, or --linux dir
node scripts/npm/platform-package.mjs --key win32-x64 --source dist/win-unpacked
```

`pack-launcher.mjs` needs a `meta.json` for all three platforms under `dist/npm`, and `pnpm build:npm` first.
