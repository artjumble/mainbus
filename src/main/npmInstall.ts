// Whether this app is a copy the npm launcher unpacked: its version folder holds the launcher's marker. Read from
// disk rather than the environment, so it stays true after a relaunch and an inherited variable can't set it.
import path from 'node:path'
import { appExecutable } from '../cli/launcher/platform'
import { MARKER } from '../cli/launcher/versions'

export function isNpmInstall(app: {
  packaged: boolean
  execPath: string
  platform: NodeJS.Platform
  exists: (file: string) => boolean
}): boolean {
  if (!app.packaged) return false
  const paths = app.platform === 'win32' ? path.win32 : path.posix
  // The version folder is above the executable by as many steps as the executable's path inside it has.
  const up = appExecutable(app.platform)
    .split('/')
    .map(() => '..')
  return app.exists(paths.join(app.execPath, ...up, MARKER))
}
