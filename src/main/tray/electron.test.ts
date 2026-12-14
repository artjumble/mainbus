import path from 'node:path'
import { beforeEach, describe, expect, test, vi } from 'vitest'

// Stand-ins for the parts of Electron the tray uses. The Windows-only ones are spies, so a test can see they are unused.
const e = vi.hoisted(() => {
  const image = (file: string) => ({
    file,
    isEmpty: () => false,
    getSize: () => ({ width: 16, height: 16 }),
    toBitmap: () => Buffer.alloc(16 * 16 * 4),
    addRepresentation: vi.fn(),
    setTemplateImage: vi.fn()
  })
  const trayImages: ReturnType<typeof image>[] = []
  class Tray {
    constructor(img: ReturnType<typeof image>) {
      trayImages.push(img)
    }
    setImage(img: ReturnType<typeof image>): void {
      trayImages.push(img)
    }
    setToolTip(): void {}
    setContextMenu(): void {}
    isDestroyed(): boolean {
      return false
    }
    on(): void {}
    destroy(): void {}
  }
  return {
    trayImages,
    Tray,
    app: {
      dock: { setBadge: vi.fn(), bounce: vi.fn() },
      setBadgeCount: vi.fn(),
      setAppUserModelId: vi.fn(),
      getPath: vi.fn(() => 'appData')
    },
    shell: { readShortcutLink: vi.fn(), writeShortcutLink: vi.fn() },
    nativeImage: {
      createFromPath: vi.fn(image),
      createEmpty: vi.fn(() => image('')),
      createFromBitmap: vi.fn(() => image(''))
    },
    nativeTheme: { on: vi.fn(), removeListener: vi.fn() }
  }
})

vi.mock('electron', () => ({
  app: e.app,
  shell: e.shell,
  nativeImage: e.nativeImage,
  nativeTheme: e.nativeTheme,
  Tray: e.Tray,
  Menu: { buildFromTemplate: vi.fn() },
  Notification: vi.fn(),
  BrowserWindow: vi.fn()
}))

import { electronTrayView, electronWindowPort, ensureStartMenuShortcut } from './electron'

const win = { isDestroyed: () => false, setOverlayIcon: vi.fn(), flashFrame: vi.fn() }
const port = (platform: NodeJS.Platform) =>
  electronWindowPort(
    () => win as never,
    () => win as never,
    null,
    platform
  )
const badge = (count: number) => ({ count, text: count > 0 ? String(Math.min(count, 9)) : null, description: '' })

beforeEach(() => {
  vi.clearAllMocks()
  e.trayImages.length = 0
})

describe('on macOS, no Windows-only API is called', () => {
  test('the needs-you count is the Dock badge', () => {
    const window = port('darwin')
    for (const count of [3, 12, 0]) window.setBadge(badge(count))
    expect(e.app.dock.setBadge.mock.calls).toEqual([['3'], ['12'], ['']])
    expect(win.setOverlayIcon).not.toHaveBeenCalled()
    expect(e.app.setBadgeCount).not.toHaveBeenCalled()
  })

  test('a request for attention bounces the Dock once', () => {
    port('darwin').requestAttention()
    expect(e.app.dock.bounce.mock.calls).toEqual([['informational']])
    expect(win.flashFrame).not.toHaveBeenCalled()
  })

  test('the menu bar icon is a template image, with its own needs-you file', () => {
    const view = electronTrayView('icons', 'darwin')
    view.setDot(true)
    view.setDot(false)
    const [plain, needsYou, again] = e.trayImages
    expect(plain!.file).toBe(path.join('icons', 'mainbus-trayTemplate.png'))
    expect(needsYou!.file).toBe(path.join('icons', 'mainbus-tray-needs-youTemplate.png'))
    expect(again).toBe(plain)
    expect(plain!.setTemplateImage).toHaveBeenCalledWith(true)
    expect(needsYou!.setTemplateImage).toHaveBeenCalledWith(true)
    expect(e.nativeTheme.on).not.toHaveBeenCalled()
  })

  test('there is no Start Menu shortcut or app user model ID', () => {
    ensureStartMenuShortcut('darwin')
    expect(e.app.setAppUserModelId).not.toHaveBeenCalled()
    expect(e.shell.readShortcutLink).not.toHaveBeenCalled()
    expect(e.shell.writeShortcutLink).not.toHaveBeenCalled()
  })
})

describe('the other platforms keep their badges', () => {
  test('Windows draws an overlay icon and leaves the Dock alone', () => {
    const window = port('win32')
    window.setBadge(badge(2))
    window.setBadge(badge(0))
    window.requestAttention()
    expect(win.setOverlayIcon).toHaveBeenCalledTimes(2)
    expect(e.app.dock.setBadge).not.toHaveBeenCalled()
    expect(e.app.dock.bounce).not.toHaveBeenCalled()
    expect(win.flashFrame).not.toHaveBeenCalled()
  })

  test('Linux sets the launcher count', () => {
    port('linux').setBadge(badge(4))
    expect(e.app.setBadgeCount.mock.calls).toEqual([[4]])
    expect(e.app.dock.setBadge).not.toHaveBeenCalled()
    expect(win.setOverlayIcon).not.toHaveBeenCalled()
  })
})
