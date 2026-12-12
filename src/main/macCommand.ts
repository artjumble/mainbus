// The `mainbus` command for a macOS app that isn't a stable build (one dragged into /Applications from the dmg):
// a small sh script in ~/.local/bin that runs the CLI bundled in that app. Writing it needs no admin rights.
import fs from 'node:fs/promises'
import path from 'node:path'

const MARKER = '# Installed by Mainbus (Settings > Connect agents)'

/** The .app folder that holds the executable (Mainbus.app/Contents/MacOS/Mainbus). */
export function bundleOf(execPath: string): string {
  return path.posix.resolve(path.posix.dirname(execPath), '..', '..')
}

/** Whether the bundle sits where the stable build script puts it (app/<yyyymmdd-hhmm-rev>/Mainbus.app), which has its own launcher. */
export function isStableLayout(bundle: string): boolean {
  const build = path.posix.dirname(bundle)
  return /^\d{8}-\d{4}-/.test(path.posix.basename(build)) && path.posix.basename(path.posix.dirname(build)) === 'app'
}

/** Where the command goes. */
export function commandPath(homeDir: string): string {
  return path.posix.join(homeDir, '.local', 'bin', 'mainbus')
}

/** The command's text for the app at `bundle`. It never starts the app. */
export function commandScript(bundle: string): string {
  return `#!/bin/sh
${MARKER}
# The mainbus CLI and MCP server (mainbus ticket ..., mainbus mcp) of the Mainbus app below, run on the app's
# own binary in Node mode, so no separate Node install is needed. It never starts the app.
app='${bundle.replace(/'/g, `'\\''`)}'
cli="$app/Contents/Resources/cli/mainbus.cjs"
if [ ! -f "$cli" ]; then
  printf '%s\\n' "Mainbus isn't at $app any more. Open Mainbus, then Settings > Connect agents, and set up the mainbus command again." >&2
  exit 3
fi
ELECTRON_RUN_AS_NODE=1
export ELECTRON_RUN_AS_NODE
exec "$app/Contents/MacOS/Mainbus" "$cli" "$@"
`
}

/**
 * Writes the command for the running app. Refuses an app that will move (opened from the dmg, or translocated by
 * Gatekeeper) and a stable build, and leaves alone a `mainbus` that Mainbus didn't write (the npm package also
 * installs one). Edits no shell file.
 */
export async function installMacCommand({ execPath, homeDir }: { execPath: string; homeDir: string }): Promise<void> {
  const bundle = bundleOf(execPath)
  if (bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) {
    throw new Error('Move Mainbus to your Applications folder first, then open it from there.')
  }
  if (isStableLayout(bundle)) throw new Error('This stable build already has its own mainbus launcher.')

  const file = commandPath(homeDir)
  await fs.mkdir(path.posix.dirname(file), { recursive: true })
  const found = await fs.lstat(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null
    throw err
  })
  if (found && !(found.isFile() && (await fs.readFile(file, 'utf8')).includes(MARKER))) {
    throw new Error("~/.local/bin/mainbus already exists and Mainbus didn't write it. Move it away, then try again.")
  }

  // Written aside and renamed over, so a running agent never reads half a script.
  const tmp = `${file}.tmp`
  await fs.rm(tmp, { force: true })
  await fs.writeFile(tmp, commandScript(bundle), { flag: 'wx' })
  await fs.chmod(tmp, 0o755)
  await fs.rename(tmp, file)
}
