// `mainbus uninstall [--purge-app]`: removes the unpacked app, and nothing else in the data home.
import fs from 'node:fs'
import { NPM_PACKAGE } from '../../shared/npmPackage'
import path from 'node:path'
import { agentRefusal, appRootOf, type Host } from './host'
import { entries, isVersionName, readPointer, removeTree, removeVersion, tmpPid, type Remove } from './versions'

const USAGE = `Usage: mainbus uninstall [--purge-app]

Removes the app versions that mainbus unpacked. --purge-app removes the whole app folder, stable builds included.
Your board, settings and ticket folders stay either way.`

/** Returns the exit code: 0 done, 1 usage, 2 something couldn't be removed. */
export function uninstallApp(host: Host, args: string[], remove: Remove = removeTree): number {
  if (args.some((arg) => arg !== '--purge-app')) {
    host.err(USAGE)
    return 1
  }
  const refusal = agentRefusal(host)
  if (refusal) {
    host.err(`mainbus: ${refusal}`)
    return 2
  }
  const purge = args.includes('--purge-app')
  const appRoot = appRootOf(host)
  const removed: string[] = []
  const failed: string[] = []
  const attempt = (target: string, run: () => void) => {
    try {
      run()
      removed.push(target)
    } catch (error) {
      failed.push(`${target} (${(error as Error).message})`)
    }
  }

  try {
    for (const name of entries(appRoot)) {
      const target = path.join(appRoot, name)
      if (isVersionName(name)) attempt(target, () => removeVersion(target, remove))
      else if (purge || tmpPid(name) !== null) attempt(target, () => remove(target))
    }
    if (purge) {
      if (failed.length === 0 && fs.existsSync(appRoot)) attempt(appRoot, () => remove(appRoot))
    } else {
      // A pointer at a removed version would send `<home>/bin/mainbus` to a folder that is gone.
      for (const file of ['current.txt', 'previous.txt'] as const) {
        const name = readPointer(appRoot, file)
        if (name && removed.includes(path.join(appRoot, name))) remove(path.join(appRoot, file))
      }
    }
  } catch (error) {
    failed.push(`${appRoot} (${(error as Error).message})`)
  }

  for (const target of removed) host.out(`Removed ${target}`)
  if (failed.length > 0) {
    for (const target of failed) host.err(`mainbus: couldn't remove ${target}`)
    host.err('mainbus: close Mainbus and run this again.')
    return 2
  }
  if (removed.length === 0) host.out(`Nothing to remove in ${appRoot}`)
  host.out(`To remove the mainbus package too, run \`npm uninstall -g ${NPM_PACKAGE}\`.`)
  return 0
}
