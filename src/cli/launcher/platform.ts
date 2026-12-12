// Which platform package carries the app for this machine, and what the app is called inside it.

import { platformPackageName } from '../../shared/npmPackage'

export const SUPPORTED_PLATFORMS = ['win32-x64', 'darwin-arm64', 'linux-x64'] as const

export type PlatformKey = (typeof SUPPORTED_PLATFORMS)[number]

export interface Machine {
  platform: NodeJS.Platform
  arch: string
  /** Linux only. */
  libc?: 'glibc' | 'musl'
}

/** The C library of a Linux machine, from a Node diagnostic report: only a glibc build reports its version. */
export function linuxLibc(report: unknown): 'glibc' | 'musl' {
  const header = (report as { header?: { glibcVersionRuntime?: unknown } } | null | undefined)?.header
  return header?.glibcVersionRuntime ? 'glibc' : 'musl'
}

/** The `<os>-<arch>` of the `@artjumble/mainbus-*` package for this machine. Throws for a machine without one. */
export function platformPackage({ platform, arch, libc }: Machine): { key: PlatformKey; name: string } {
  const wanted = `${platform}-${arch}`
  const key = SUPPORTED_PLATFORMS.find((supported) => supported === wanted)
  if (!key || (platform === 'linux' && libc !== 'glibc')) {
    const found = platform === 'linux' && libc === 'musl' ? `${wanted} with musl` : wanted
    throw new Error(
      `the Mainbus app isn't available for ${found}. Supported: ${SUPPORTED_PLATFORMS.join(', ')} (Linux needs glibc).`
    )
  }
  return { key, name: platformPackageName(key) }
}

/** Why the app couldn't open a window here, or null. Only Linux can be without a display. */
export function displayProblem(platform: NodeJS.Platform, env: Record<string, string | undefined>): string | null {
  if (platform !== 'linux' || env.DISPLAY || env.WAYLAND_DISPLAY) return null
  return (
    'there is no display (neither DISPLAY nor WAYLAND_DISPLAY is set): the Mainbus app needs a graphical session. ' +
    '`mainbus ticket` and `mainbus mcp` work without one.'
  )
}

/** The app's executable, relative to the folder it is extracted into (always with forward slashes). */
export function appExecutable(platform: NodeJS.Platform): string {
  if (platform === 'win32') return 'Mainbus.exe'
  if (platform === 'darwin') return 'Mainbus.app/Contents/MacOS/Mainbus'
  return 'mainbus-app'
}
