# Releasing the macOS build

The **Release (macOS)** workflow (`.github/workflows/release-mac.yml`) builds the Apple silicon app, signs it with a Developer ID Application certificate and the hardened runtime, notarizes it, checks the result, and uploads a dmg and a zip to a **draft** GitHub Release. It runs only when you start it, never on pull requests. Local builds (`pnpm build:stable`) and the CI Package (macOS) job stay ad-hoc signed and need no Apple account.

## Secrets

They live in the protected `release` environment (Settings > Environments > release), not in repository secrets.

| Secret | Holds |
| --- | --- |
| `CSC_LINK` | The Developer ID Application certificate and its private key, exported as a .p12 and base64-encoded |
| `CSC_KEY_PASSWORD` | The password you set when exporting the .p12 |
| `APPLE_API_KEY` | The **contents** of the App Store Connect API key (the .p8 file). electron-builder wants a file path, so the workflow writes the contents to `$RUNNER_TEMP/AuthKey.p8` and points `APPLE_API_KEY` at that file for the build step. The file is deleted at the end of every run |
| `APPLE_API_KEY_ID` | The key's ID |
| `APPLE_API_ISSUER` | The issuer ID shown on the App Store Connect keys page |

The name `APPLE_API_KEY` means the contents in the secret and the path in the build step. If that is confusing, rename the secret to `APPLE_API_KEY_P8` and change the one `secrets.APPLE_API_KEY` line in the workflow to match.

## Running a release

1. Merge the workflow to `main`. GitHub lists a manually started workflow only once its file is on the default branch.
2. Raise `version` in `package.json` if needed; the draft is tagged `v<version>`.
3. Actions > Release (macOS) > Run workflow, branch `main`, or `gh workflow run release-mac.yml --ref main`.
4. Approve the run for the `release` environment if it asks.
5. When it finishes, open the draft under Releases, check it (below), then publish.

## What the run proves

- `codesign --verify --deep --strict` passes, the signature is from a Developer ID Application authority, the hardened runtime flag is on, and the entitlements are exactly allow-jit and audio-input (no unsigned executable memory).
- `spctl` reports `source=Notarized Developer ID` for the app and the dmg, and `stapler validate` passes for the app, the dmg and the app inside the zip.
- `scripts/ci/check-stable-mac.sh` installs the signed app into a temporary data home and runs `mainbus ticket list` and `mainbus mcp` through its binary as Node, under the hardened runtime.
- No step prints a secret, and the key file and temporary keychains are removed even if the run fails.

If the signed app crashes or the microphone is silently denied, look at the entitlements first. Add one only with a written reason.

## Hand checks on a Mac

Download the dmg from the draft release (so it carries the quarantine flag), then:

1. Open it and drag the app out. No Gatekeeper warning appears.
2. Start dictation: the microphone prompt appears, and dictation works.
3. A notification from a ticket event shows.
4. Check the CLI in a throwaway data home, which leaves your real stable install alone. Use the app's path after you dragged it out (or `/Volumes/Mainbus/Mainbus.app` from the mounted dmg):

   ```sh
   home="$(mktemp -d)/Mainbus"
   sh scripts/install-stable.sh /path/to/Mainbus.app "$home" 20261210-1200-signed
   # The launcher never starts the app, so start the signed app on that home first. Run the binary directly:
   # `open` doesn't pass the shell's environment on.
   MAINBUS_HOME="$home" "$home/app/20261210-1200-signed/Mainbus.app/Contents/MacOS/Mainbus" &
   until [ -S "$home/intake.sock" ]; do sleep 1; done
   MAINBUS_HOME="$home" "$home/bin/mainbus" ticket list
   ```

   Then quit that Mainbus window. It runs alongside your real Mainbus, because the single-instance lock is per data home.

   The build name must look like `yyyymmdd-hhmm-<rev>`. Installing into `~/Library/Application Support/Mainbus` instead makes it your stable build: it replaces `current.txt` and keeps the old build as previous.

Known limit: a copy dragged into /Applications has no `mainbus` command, and Settings > Connect agents can't find a launcher. That is a separate follow-up.

## Renewing and revoking

- **Certificate (valid 5 years).** Create a new Developer ID Application certificate in the Apple Developer account, export it with its private key from Keychain Access as a .p12, run `base64 -i cert.p12 | pbcopy`, and update `CSC_LINK` and `CSC_KEY_PASSWORD`. Delete the old .p12 files.
- **Revoking the certificate.** Revoke it under Certificates in the developer account. Apps already shipped and notarized keep opening on Macs that already trust them, but Gatekeeper can refuse them once it checks the revocation, so rebuild and re-release with a new certificate.
- **API key.** In App Store Connect > Users and Access > Integrations, revoke the key and create a new one (the .p8 downloads only once). Update `APPLE_API_KEY`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. Revoking it stops new notarizations only; shipped apps are unaffected.
