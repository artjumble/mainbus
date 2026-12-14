import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as sdk from '@anthropic-ai/claude-agent-sdk'
import { app, BrowserWindow, dialog, Menu, nativeTheme, net, powerSaveBlocker, protocol, screen, session, shell } from 'electron'
import { createEngine, type Engine } from '../engine'
import { runCommand, type CommandRunner } from '../engine/git/command'
import { FakeGh } from '../engine/git/fakeGh'
import { FakeClock } from '../engine/holds/clock'
import { runGit } from '../engine/git/git'
import { invocationDir, resolveHome } from '../engine/home'
import { intakeEndpoint } from '../engine/intake/endpoint'
import { startIntakeServer, type IntakeServer } from '../engine/intake/server'
import { FakeRuntime, orchestratorScriptFromFile, scriptFromFile, type FakeScriptFile } from '../engine/runtime/fakeRuntime'
import { execFileNode, resolveClaude, type ExecFn } from '../engine/runtime/resolveClaude'
import { SdkRuntime } from '../engine/runtime/sdkRuntime'
import { applyLoginShellPath } from '../engine/runtime/shellPath'
import type { AgentRuntime } from '../engine/runtime/types'
import { iconDir, windowIconFile } from './appIcon'
import { appMenuTemplate } from './appMenu'
import { NAVIGATE_CHANNEL, type AppNavigation } from '../shared/api'
import { developerFromEnv } from '../shared/developer'
import { isAppUrl, isExternalWebUrl } from './appUrl'
import { attachContextMenu, ensureSpellCheckLanguages } from './contextMenu'
import { fakeClaudeExec } from './fakeExec'
import { registerIpc } from './ipc'
import { isNpmInstall } from './npmInstall'
import { agentLauncher } from './launcher'
import { installMacCommand } from './macCommand'
import { TrayController } from './tray/controller'
import { electronNotifier, electronTrayView, electronWindowPort, ensureStartMenuShortcut, filePrefs, realTimer } from './tray/electron'
import { recordingNotifier, recordTrayView, type TrayTestHook } from './tray/recording'
import { MODEL_SCHEME, modelFilePath } from './modelProtocol'
import { allowPermission } from './permissions'
import { launchMaximizedFromEnv, testClockStartFromEnv, testQuitGraceFromEnv, testReposFromEnv, testWindowModeFromEnv, testWindowSizeFromEnv, trayTestHookFromEnv, voiceFakeFromEnv } from './testHooks'
import { bringBack, openOnLaunch } from './windowMode'
import { mainWindowOptions, minimumWindowSize } from './windowOptions'
import { WindowTheme } from './windowTheme'

/** End-to-end tests only (MAINBUS_E2E_WINDOW): the main window is hidden, or shown without focus, with background throttling off. Null is the normal app. */
const windowMode = testWindowModeFromEnv(process.env)

// Electron's fs treats a .asar file as a folder, so deleting a ticket's scratch folder that holds an agent's
// node_modules\electron (its dist\resources\default_app.asar) never finished, and the window never opened.
// original-fs is Node's fs without that. Loaded with require: it is an Electron built-in the bundler doesn't know.
const originalFs = createRequire(import.meta.url)('original-fs') as typeof fs
const removeDir = (dir: string): Promise<void> => originalFs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 })

let mainWindow: BrowserWindow | null = null
let engine: Engine | null = null
let intake: IntakeServer | null = null
let tray: TrayController | null = null
/** Set when the app is quitting, so closing the window then really closes it instead of hiding it to the tray. */
let quitting = false
/** Why the intake pipe couldn't be opened; shown in the Connect agents settings. */
let intakeError: string | null = null
/** The window frame and background in the scheme of the Theme setting; set once the engine has read the setting. */
let windowTheme: WindowTheme | null = null

/**
 * The tray icon, the taskbar badge and the toasts. Not essential: when they can't start, the app runs without them
 * and the window closes as it always did. A test run records the toasts instead of showing them, and exposes the tray.
 */
function startTray(running: Engine): void {
  try {
    const testing = trayTestHookFromEnv(process.env)
    // Windows shows toasts only for an app with a Start Menu shortcut: the installed app keeps one. Never in development or tests.
    if (app.isPackaged && !process.env['MAINBUS_HOME']) ensureStartMenuShortcut()
    let view = electronTrayView(icons)
    let notifier = electronNotifier(windowIcon)
    const hook: Partial<TrayTestHook> = {}
    if (testing) {
      const trayView = recordTrayView(view)
      const toasts = recordingNotifier()
      view = trayView.view
      notifier = toasts.notifier
      Object.assign(hook, trayView.hook, toasts.hook)
    }
    const controller = new TrayController({
      source: { invoke: (command, ...args) => (running.invoke as (k: string, ...a: unknown[]) => never)(command, ...args), on: (l) => running.on(l) },
      view,
      window: electronWindowPort(() => mainWindow, openMainWindow, windowMode),
      notifier,
      prefs: filePrefs(path.join(home.root, 'electron', 'tray.json')),
      quit: () => app.quit(),
      platform: process.platform,
      timer: realTimer,
      quitGraceMs: testQuitGraceFromEnv(process.env) ?? undefined,
      onError: (err) => console.error('Mainbus tray:', err)
    })
    tray = controller
    if (testing) (globalThis as { __mainbusTray?: Partial<TrayTestHook> }).__mainbusTray = hook
    void controller.start()
  } catch (err) {
    console.error('Mainbus could not start its tray icon:', err)
  }
}

/** The one page the window may show: the dev server in dev, the built renderer otherwise. */
function appUrl(): string {
  return process.env['ELECTRON_RENDERER_URL'] ?? pathToFileURL(path.join(import.meta.dirname, '../renderer/index.html')).href
}

/** The address the window loads: the app's page, and with the fake voice test hook a query that makes the page use a fake transcriber. */
function pageUrl(page: string): string {
  if (!voiceFakeFromEnv(process.env)) return page
  const url = new URL(page)
  url.searchParams.set('voice', 'fake')
  return url.href
}

/** Keeps the machine from sleeping while unattended mode has work under way; the engine starts and stops it. */
let blockerId: number | null = null
const keepAwake = {
  start(): void {
    blockerId ??= powerSaveBlocker.start('prevent-app-suspension')
  },
  stop(): void {
    if (blockerId === null) return
    powerSaveBlocker.stop(blockerId)
    blockerId = null
  }
}

function openExternally(url: string): void {
  if (isExternalWebUrl(url)) void shell.openExternal(url)
}

/** Opens the main window and keeps `mainWindow` pointing at it; the tray calls this when no window is left. */
function openMainWindow(): BrowserWindow {
  const win = createWindow()
  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  return win
}

/** Restores, shows and focuses the main window; opens a new one if it was destroyed. */
function showMainWindow(): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) return openMainWindow()
  bringBack(mainWindow, windowMode)
  return mainWindow
}

/** The application menu's Settings…: shows the window, then asks the page to open the app settings. */
function openSettings(): void {
  const win = showMainWindow()
  const nav: AppNavigation = { to: 'appSettings' }
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => win.webContents.send(NAVIGATE_CHANNEL, nav))
  else win.webContents.send(NAVIGATE_CHANNEL, nav)
}

/**
 * Gives the window its minimum size, and again whenever a display's usable area changes (the Dock or the taskbar
 * resized or moved), which can happen just after launch.
 */
function keepMinimumSize(win: BrowserWindow): void {
  const apply = (): void => {
    if (win.isDestroyed()) return
    const { width, height } = minimumWindowSize(screen.getDisplayMatching(win.getBounds()).workAreaSize)
    win.setMinimumSize(width, height)
  }
  const changed = (_event: unknown, _display: unknown, metrics: string[]): void => {
    if (metrics.includes('workArea')) apply()
  }
  apply()
  screen.on('display-metrics-changed', changed)
  win.once('closed', () => screen.removeListener('display-metrics-changed', changed))
}

function createWindow(): BrowserWindow {
  // Not app.getLocale(): the packaged app has only the en-US locale pack, so Chromium's locale is always en-US.
  const systemLanguage = app.getPreferredSystemLanguages()[0] ?? app.getLocale()
  const win = new BrowserWindow(
    mainWindowOptions({
      systemLanguage,
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      icon: windowIcon,
      background: windowTheme?.background() ?? null,
      testSize: testWindowSizeFromEnv(process.env),
      testMode: windowMode
    })
  )
  if (trayTestHookFromEnv(process.env)) {
    // End-to-end tests only: the icon each window was given, since Electron can't read it back.
    const given = ((globalThis as { __mainbusWindowIcons?: Record<number, string> }).__mainbusWindowIcons ??= {})
    given[win.id] = windowIcon
  }
  // Opens maximized; 1280×800 is the size it restores to, and the smallest it can be made, or the screen's usable area if that is smaller.
  // A scripted run keeps its fixed size and no minimum (its specs use smaller windows) unless it asks for the normal launch.
  // setMinimumSize, not minWidth in the options: with useContentSize (test runs) those would limit the content size.
  const maximize = launchMaximizedFromEnv(process.env)
  if (maximize) keepMinimumSize(win)
  openOnLaunch(win, { mode: windowMode, maximize })

  // Closing the window may keep Mainbus running instead (the When I close the window setting). Electron can't wait for
  // an async answer, so the close is always held back and the tray controller then hides the window or quits.
  win.on('close', (event) => {
    if (quitting || !tray) return
    event.preventDefault()
    void tray.handleClose()
  })
  // Back on screen, however it got there (the Dock, a second launch, the taskbar): a pending quit is off.
  win.on('show', () => tray?.windowShown())
  win.on('restore', () => tray?.windowShown())

  // Keep the title fixed rather than letting the page title replace it.
  win.on('page-title-updated', (event) => event.preventDefault())

  // The thread shows agent-written text and links. A page that is not ours must never load in this
  // window, because it would get `window.mainbus`: web links open in the user's browser instead.
  const home = appUrl()
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url)
    return { action: 'deny' }
  })
  // Anything not clearly the app's own page is blocked, including when the check itself fails.
  const isHome = (url: string): boolean => {
    try {
      return isAppUrl(url, home)
    } catch {
      return false
    }
  }
  win.webContents.on('will-navigate', (event, url) => {
    if (isHome(url)) return
    event.preventDefault()
    openExternally(url)
  })
  win.webContents.on('will-redirect', (event, url) => {
    if (!isHome(url)) event.preventDefault()
  })

  // Spelling fixes and the edit actions in text fields. A test run records the menu instead of showing it.
  ensureSpellCheckLanguages(win.webContents.session, systemLanguage)
  const menuHook = trayTestHookFromEnv(process.env) ? { last: [] as unknown[] } : null
  if (menuHook) (globalThis as { __mainbusContextMenu?: unknown }).__mainbusContextMenu = menuHook
  attachContextMenu(win.webContents, win.webContents.session, menuHook ? (items) => (menuHook.last = items) : undefined)

  void win.loadURL(pageUrl(home))
  return win
}

/**
 * `MAINBUS_RUNTIME=fake:<script.json>` plays a scripted agent for tests. It is honored only when
 * MAINBUS_HOME is set, so a stray variable can never replace the real agent in a normal install.
 * A fake run also fakes the `claude` probes, so setup is ok without Claude Code installed, and the GitHub CLI, so
 * opening a pull request never reaches GitHub (git itself still runs, against the test's own repositories).
 * Otherwise the user's own `claude` drives the agents; with no usable `claude`, there is no runtime.
 */
async function chooseRuntime(clock: FakeClock | undefined): Promise<{ runtime: AgentRuntime | null; exec: ExecFn; commands: CommandRunner }> {
  const fake = process.env['MAINBUS_RUNTIME']
  if (fake?.startsWith('fake:') && process.env['MAINBUS_HOME']) {
    const script = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), fake.slice('fake:'.length)), 'utf8')) as FakeScriptFile
    const runtime = new FakeRuntime(scriptFromFile(script), {
      orchestrator: orchestratorScriptFromFile(script),
      // Sessions outlive the process, so an agent can be resumed after the app was killed.
      sessionsFile: path.join(home.root, 'fake-sessions.json'),
      // The test clock, when there is one, for scripts that move the time on between their events.
      ...(clock ? { clock } : {})
    })
    return { runtime, exec: fakeClaudeExec, commands: new FakeGh().runner(runCommand) }
  }
  const setup = await resolveClaude(execFileNode)
  return {
    runtime: setup.ok ? new SdkRuntime(setup.path, sdk, { agentHome: home.root }) : null,
    exec: execFileNode,
    commands: runCommand
  }
}

// The data home comes first: the lock lives in userData, so stable, dev and test runs each get their own.
// A relative MAINBUS_HOME is taken from where `pnpm dev` was typed, as the CLI does for `pnpm mainbus`.
const home = resolveHome(
  process.env,
  app.isPackaged ? 'stable' : 'dev',
  os.homedir(),
  invocationDir(process.env, 'dev', process.cwd())
)
app.setPath('userData', path.join(home.root, 'electron'))

// The speech worker reads the downloaded models through mainbus-model://models/<model>/<file>, a scheme only this app serves.
protocol.registerSchemesAsPrivileged([
  { scheme: MODEL_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
])
// End-to-end tests only: Chromium's own fake microphone, so no test uses a real one.
if (voiceFakeFromEnv(process.env)) app.commandLine.appendSwitch('use-fake-device-for-media-stream')

const icons = iconDir({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() })
const windowIcon = windowIconFile(icons)

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  /** False until the engine and the first window exist: a Dock click at launch must not open a second window. */
  let ready = false
  app.on('second-instance', () => {
    if (ready) showMainWindow()
  })
  // macOS: a click on the Dock icon brings the window back, or opens a new one if it was really closed.
  app.on('activate', () => {
    if (ready) showMainWindow()
  })

  void app
    .whenReady()
    .then(async () => {
      // End-to-end tests only: a clock that moves when the test says (`__mainbusClock.advance(ms)` from the main process).
      const clockStart = testClockStartFromEnv(process.env)
      const clock = clockStart ? new FakeClock(clockStart) : undefined
      if (clock) (globalThis as { __mainbusClock?: FakeClock }).__mainbusClock = clock
      protocol.handle(MODEL_SCHEME, async (request) => {
        const file = request.method === 'GET' ? modelFilePath(request.url, home.models) : null
        if (!file) return new Response('Not found', { status: 404 })
        const res = await net.fetch(pathToFileURL(file).href).catch(() => null)
        if (!res?.ok) return new Response('Not found', { status: 404 })
        // The page is a file:// or localhost origin, so the worker's fetch is cross-origin.
        const headers = new Headers(res.headers)
        headers.set('Access-Control-Allow-Origin', '*')
        return new Response(res.body, { status: 200, headers })
      })
      // Only the app's own page gets a permission, and of the camera and microphone only the microphone.
      const allowed = (permission: string, details: Parameters<typeof allowPermission>[1], fallbackUrl: string): boolean => {
        try {
          return allowPermission(permission, { ...details, requestingUrl: details.requestingUrl ?? fallbackUrl }, appUrl())
        } catch {
          return false
        }
      }
      session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
        callback(allowed(permission, details as Parameters<typeof allowPermission>[1], webContents.getURL()))
      })
      session.defaultSession.setPermissionCheckHandler((webContents, permission, _origin, details) =>
        allowed(permission, details as Parameters<typeof allowPermission>[1], webContents?.getURL() ?? '')
      )
      await applyLoginShellPath(process.env)
      const { runtime, exec, commands } = await chooseRuntime(clock)
      const npmInstall = isNpmInstall({ packaged: app.isPackaged, execPath: process.execPath, platform: process.platform, exists: fs.existsSync })
      engine = await createEngine({
        paths: home,
        appVersion: app.getVersion(),
        npmInstall,
        migrationsDir: app.isPackaged
          ? path.join(process.resourcesPath, 'migrations')
          : path.join(app.getAppPath(), 'src/engine/db/migrations'),
        runtime,
        developerFromEnv: developerFromEnv(process.env),
        git: runGit,
        exec,
        commands,
        removeDir,
        // Asked each time: the macOS command can be set up while the app runs.
        launcher: () =>
          agentLauncher({
            packaged: app.isPackaged,
            execPath: process.execPath,
            appPath: app.getAppPath(),
            home: process.env['MAINBUS_HOME'] ? home.root : null,
            homeDir: os.homedir(),
            pathEnv: process.env['PATH'],
            npmInstall,
            version: app.getVersion()
          }),
        ...(process.platform === 'darwin' && app.isPackaged
          ? { installAgentCommand: () => installMacCommand({ execPath: process.execPath, homeDir: os.homedir() }) }
          : {}),
        intakeError: () => intakeError,
        // Read here, before WindowTheme sets nativeTheme.themeSource, so it is still the system's own scheme.
        systemDark: nativeTheme.shouldUseDarkColors,
        keepAwake,
        fileShell: {
          openPath: async (p) => {
            const why = await shell.openPath(p)
            if (why !== '') throw new Error(why)
          },
          showItem: (p) => shell.showItemInFolder(p)
        },
        // With the test clock, the stuck detector's once-a-minute check moves with it. The freshness check stays on the real timer: a fake two-day advance would run hundreds of git checks.
        ...(clock ? { clock, stuck: { timer: clock } } : {})
      })
      try {
        registerIpc(engine, () => mainWindow, appUrl(), testReposFromEnv(process.env))
        const themed = new WindowTheme(nativeTheme, () => mainWindow)
        themed.apply((await engine.invoke('settings.get')).theme)
        engine.on((e) => {
          if (e.type === 'theme.changed') themed.apply(e.theme)
        })
        windowTheme = themed
        const template = appMenuTemplate({ platform: process.platform, dev: !app.isPackaged, openSettings })
        if (template) Menu.setApplicationMenu(Menu.buildFromTemplate(template))
        if (process.platform === 'darwin') {
          app.setAboutPanelOptions({ applicationName: 'Mainbus', applicationVersion: app.getVersion() })
          if (!app.isPackaged) {
            try {
              app.dock?.setIcon(path.join(app.getAppPath(), 'build', 'icon.png'))
            } catch (err) {
              console.error('Mainbus could not set the Dock icon:', err)
            }
          }
        }
        openMainWindow()
        ready = true
      } catch (err) {
        // The window never opened: close the database cleanly before giving up.
        await engine.dispose().catch(() => {})
        throw err
      }
      startTray(engine)
      // Local agents file tickets through the pipe. The board works without it, so a failure doesn't stop the
      // app: it is logged, and the Connect agents settings show it.
      const running = engine
      const endpoint = intakeEndpoint(home.root)
      intake = await startIntakeServer(endpoint, (method, params) => running.intake(method, params)).catch((err: unknown) => {
        console.error(`Mainbus could not start the agent intake on ${endpoint}:`, err)
        intakeError = `Mainbus couldn't open ${endpoint}: ${err instanceof Error ? err.message : String(err)}`
        return null
      })
    })
    .catch((err: unknown) => {
      dialog.showErrorBox('Mainbus could not start', err instanceof Error ? err.message : String(err))
      app.exit(1)
    })

  // Quit only after the engine has stopped its agents and closed the database. A second quit request
  // while that is under way is held off too, and the first dispose is the only one.
  let disposing: Promise<void> | null = null
  let disposed = false
  app.on('before-quit', (event) => {
    // First of all: from here on closing the window closes it, so quitting never waits on a window hidden in the tray.
    quitting = true
    if (disposed || !engine) return
    event.preventDefault()
    tray?.dispose()
    tray = null
    disposing ??= Promise.resolve(intake?.close())
      .then(() => engine?.dispose())
      .catch((err: unknown) => {
        console.error('Mainbus could not shut down cleanly:', err)
      })
      .finally(() => {
        disposed = true
        app.quit()
      })
  })

  // On macOS the app stays in the Dock with no window.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
