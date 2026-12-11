# npm packaging spike (#149)

Throwaway code that measures the per-platform-package approach from the #127 report. Results: `docs/spikes/`.

1. `pnpm build`, `pnpm exec electron-builder --win dir`, then
   `pnpm exec electron-builder --win dir --config packaging/spike/electron-builder.with-claude.yml`.
2. `node packaging/spike/run.mjs [workdir]` (plain node, Windows only). It packs local tarballs, installs them with
   `npm i -g --prefix <workdir>/... --cache <workdir>/...`, extracts and launches the app with a temporary `MAINBUS_HOME`.

It never publishes and never touches the real global npm prefix. The launcher refuses to run without `MAINBUS_HOME`.
