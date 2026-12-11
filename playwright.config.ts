import { defineConfig } from '@playwright/test'
import { installLaunchRetry } from './e2e/launchRetry'
import { installWindowMode } from './e2e/windowMode'

// macOS's temp folder (/var/folders/xx/<30 characters>/T/) is about 50 bytes, and a Unix socket path is limited to 104
// bytes there. The specs put the agent endpoint's socket inside a temp folder, so use a short one. This file loads in
// the runner and in every worker, and the app inherits the environment. It is /private/tmp, not its symlink /tmp: the
// app and the CLI resolve real paths, and the specs compare them with the folders they created.
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'

// One retry of a failed Electron launch ("Process failed to launch!") for every spec; see e2e/launchRetry.ts.
installLaunchRetry()
// The parallel project runs the app hidden and the serial one visible but inactive; see e2e/windowMode.ts.
installWindowMode()

// Specs that depend on hover, focus, the tray, OS notifications, window state
// or animation timing run one at a time, in their own project, with the window
// visible but inactive (it doesn't take the keyboard). Everything else runs in
// parallel with the window hidden. A new spec of that kind goes in this list.
const SERIAL_SPECS = [
  '**/tray.spec.ts', // tray, OS notifications and window visibility
  '**/appWindow.spec.ts', // maximized OS window state
  '**/loadingButtons.spec.ts', // hover-revealed buttons
  '**/doneColumn.spec.ts', // focus after Move to Done, with cleanup timing
  '**/archive.spec.ts', // focus and the Done link
  '**/redesignPhase5.spec.ts', // Ctrl+J focus, and layout reads at two window sizes
  '**/redesignPhase3.spec.ts', // rail hover, and layout reads at two window sizes
  '**/redesignPhase7.spec.ts', // hover reveal, and layout reads at two window sizes
  '**/workspaceRailExpand.spec.ts', // rail hover and focus expansion
  '**/keyboard.spec.ts', // focus rings and Tab order
  '**/fieldLabels.spec.ts', // hover and focus tooltips
  '**/settingsWindow.spec.ts', // animation timing before axe and layout reads
  '**/insights.spec.ts', // rail hover and tooltips, animation timing before axe
  '**/a11y.spec.ts', // rail hover, focus and animation timing
  '**/artboards.spec.ts', // hover, and animation timing before screenshots
  '**/updateFromMain.spec.ts', // hovers Done, and waits on a git freshness probe that is slow under load
  '**/deleteTicket.spec.ts', // asserts where focus is after each step of the dialog
  '**/wontDo.spec.ts', // opens the Done lane by focus
  '**/panelResize.spec.ts', // real mouse drags: under parallel load the press sometimes doesn't start the drag
  // These time out in a hidden window but pass in a visible one (found in #260): a hidden window has no real OS focus,
  // and they move or read DOM focus and keyboard input.
  '**/boardLanes.spec.ts', // real mouse drag on the board
  '**/boardSticky.spec.ts', // focus a card under the sticky header
  '**/lineup.spec.ts', // focus in the lineup editor
  '**/runSettings.spec.ts', // focus in the run settings dialog
  '**/ticketNoOverscroll.spec.ts' // focuses each field of a long ticket
]

// MAINBUS_E2E_WORKERS: a whole number or a percentage of logical cores.
// The default, 25%, is about half the physical cores: more workers starve the
// agent-run waits of CPU and make them time out.
function workerCount(): number | string {
  const raw = (process.env.MAINBUS_E2E_WORKERS ?? '25%').trim()
  if (/^\d+%$/.test(raw)) return raw
  if (/^\d+$/.test(raw) && Number(raw) >= 1) return Number(raw)
  throw new Error(
    `MAINBUS_E2E_WORKERS must be a whole number or a percentage like 25%, got "${raw}"`
  )
}

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  // Most assertions here wait on engine work that runs real git: a ticket start or handoff is about 80 git processes one
  // after another, and adding a workspace is a few dozen. Starting git gets 2-5x slower when the machine is busy (p90 of a
  // `git rev-parse` from Node: about 200 ms, against 40 ms alone). Measured: "Start -> Ready for review" takes about 2 s
  // with 1-4 workers, a median of 3.7 s and a max of 5.3 s at 6 workers, and 5-11.5 s in a full run while other agents
  // work. At Playwright's default 5 s, whichever spec hit a busy moment failed, a different one each run (merge.spec
  // failed 4 of 6 copies at 6 workers; with 15 s all passed). Nothing is stuck: the scripted lineup is still advancing.
  expect: { timeout: 15_000 },
  globalSetup: './e2e/globalSetup.ts',
  workers: workerCount(),
  reporter: 'list',
  projects: [
    // First, so its single-worker chain starts at once and sets the floor.
    { name: 'serial', testMatch: SERIAL_SPECS, workers: 1, metadata: { e2eWindow: 'inactive' } },
    { name: 'parallel', testIgnore: SERIAL_SPECS, metadata: { e2eWindow: 'hidden' } }
  ]
})
