/**
 * How the needs-you badge is shown: a drawn overlay icon on the taskbar button (Windows), the Dock badge (macOS), a
 * launcher count (Linux), or not at all.
 */
export function badgeKind(platform: NodeJS.Platform): 'overlay' | 'dock' | 'count' | 'none' {
  if (platform === 'win32') return 'overlay'
  if (platform === 'darwin') return 'dock'
  if (platform === 'linux') return 'count'
  return 'none'
}
