# Releasing Mainbus

For maintainers. The **Release** workflow (`.github/workflows/release.yml`) does the whole release:

1. builds the npm packages and the signed, notarized macOS app, dmg and zip (by calling [npm-packages.yml](release-npm.md));
2. publishes `@artjumble/mainbus-win32-x64`, `-darwin-arm64` and `-linux-x64`, then `@artjumble/mainbus`, with provenance, through npm's trusted publishing (no token);
3. creates a GitHub Release with `mainbus-app-<os>-<arch>.tar.gz` (byte for byte the `app.tar.gz` of each platform package, which the launcher downloads if npm didn't install one), the dmg, the zip and `SHASUMS256.txt`;
4. installs the published version on Windows, macOS and Linux, normally and without the platform package, and launches it.

The signing secrets are only in the protected `release` environment ([release-macos.md](release-macos.md)).

## One-time setup

1. **An npm account with two-factor authentication** that owns the `@artjumble` scope.
2. **A first publish of each package by hand.** A trusted publisher can only be added to a package that exists. A placeholder is enough. In an empty folder outside the repository, for each name:

   ```sh
   echo '{"name":"@artjumble/mainbus-win32-x64","version":"0.0.0"}' > package.json
   npm publish --access public
   ```

   Then the same with `@artjumble/mainbus-darwin-arm64`, `@artjumble/mainbus-linux-x64` and `@artjumble/mainbus`.
3. **A trusted publisher on each of the four** (npmjs.com > package > Settings > Trusted Publisher > GitHub Actions): organization or user `artjumble`, repository `mainbus`, workflow filename `release.yml`, environment `release`. See [npm's documentation](https://docs.npmjs.com/trusted-publishers).
4. **On each of the four**, Settings > Publishing access: **Require two-factor authentication and disallow tokens**. Trusted publishing still works.
5. **On GitHub**, Settings > Environments > release > Deployment branches and tags: add the tag rule `v*` next to the `main` branch. Without it the tagged run is refused.
6. Recommended: a tag ruleset (Settings > Rules > Rulesets) so that only maintainers can create `v*` tags.
7. Delete old draft releases (two `v0.1.0` drafts came from the former macOS workflow).

The repository must be public, or npm makes no provenance.

## Cutting a release

1. Set the new version in `package.json` **and** in `packaging/npm/package.json` (`version` and all three `optionalDependencies`). A pre-release such as `0.1.0-next.0` goes under npm's `next` tag; a plain version such as `0.1.0` under `latest`. Merge to `main`.
2. Dry run: `gh workflow run release.yml --ref main`. It builds and signs everything and makes a draft release, and publishes nothing. Check the draft, then delete it.
3. Tag the merged commit and push the tag:

   ```sh
   git tag v0.1.0-next.0 origin/main
   git push origin v0.1.0-next.0
   ```

4. Approve the `release` environment when asked: once for the signed Mac build and once for publishing (each has the environment's wait timer).
5. When the run is green, `npm i -g @artjumble/mainbus@next` installs a pre-release, and `npm i -g @artjumble/mainbus` a plain version. A plain install only gets what is tagged `latest`: until the first non-pre-release (or a `npm dist-tag add … latest`, below), that is the 0.0.0 placeholder, which has no command. The package pages on npmjs.com show the provenance.

To move a tested `next` version to `latest` without rebuilding, run this for all four packages (it asks for your one-time password):

```sh
npm dist-tag add @artjumble/mainbus@<version> latest
```

Before moving it, run the [fresh-machine walkthrough](manual/npm-fresh-machine.md).

The app's update notice follows `latest`.

## If something fails

- **Use "Re-run failed jobs", not a new run.** A new run builds different bytes. Packages already published are skipped only if they are the very same tarballs; otherwise publishing stops before it uploads anything. The artifacts of a run are kept for a limited time; after that, raise the version.
- **npm is slow to show the packages:** the platform packages are well over 100 MB, and npm can take much longer to show them than the small launcher, although publishing succeeded. The "GitHub release" job's "Check the published packages" step waits for up to 40 minutes and logs what it is waiting for. If it still gives up, wait, then use "Re-run failed jobs" on the same run. Don't publish again or push the tag again.
- **The GitHub release was left half made:** delete it (keep the tag), then re-run the failed job.
- **A bad version is out:** npm versions can't be replaced. Fix it, raise the version and release again, and mark the bad one with `npm deprecate @artjumble/mainbus@<version> "<why>"`.
