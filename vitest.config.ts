import fs from 'node:fs'
import os from 'node:os'
import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'

// On macOS the default temp folder (/var/folders/...) is a symlink to /private/var/..., but the engine stores
// workspaces by their real path, so tests that pass a mkdtemp path would never match. Point TMPDIR at the real
// folder; the workers inherit it. Windows is handled by CI's TEMP step.
if (process.platform !== 'win32') process.env.TMPDIR = fs.realpathSync(os.tmpdir())

const NODE_INCLUDE = ['src/engine/**/*.test.ts', 'src/main/**/*.test.ts', 'src/shared/**/*.test.ts', 'src/cli/**/*.test.ts']
// Few enough at once that their git processes don't starve each other (8 and 12 ran the full suite in about the same time).
const HEAVY_WORKERS = 12
// Builds the template git repos and the migrated database once; see src/engine/testFixtures.ts.
const FIXTURES_SETUP = 'src/engine/testFixtures.setup.ts'

/**
 * The test files that start real git or processes (a ticket start alone runs about 20 git processes). Under the full
 * suite's load they starve each other and the light tests, so they run in their own project, first, with limited
 * parallelism.
 */
const HEAVY_TESTS = [
  'src/cli/launcher/bundle.test.ts', // builds the launcher and spawns node
  'src/cli/launcher/extract.test.ts', // spawns tar
  'src/cli/launcher/launch.test.ts', // spawns tar and node
  'src/cli/main.test.ts',
  'src/cli/mcp.test.ts',
  'src/cli/npmPackage.test.ts', // spawns node and npm
  'src/cli/npmPackaging.test.ts', // spawns node, tar and npm
  'src/engine/attachments/attachments.engine.test.ts',
  'src/engine/baseTests.engine.test.ts',
  'src/engine/baseline/folder.test.ts',
  'src/engine/baseBranch.engine.test.ts',
  'src/engine/blockedBy.engine.test.ts',
  'src/engine/freshness/updateFromMain.engine.test.ts',
  'src/engine/gitCalls.engine.test.ts',
  'src/engine/git/baseBranch.test.ts',
  'src/engine/git/changedFiles.test.ts',
  'src/engine/git/folderSetup.test.ts',
  'src/engine/git/freshness.test.ts',
  'src/engine/git/merge.test.ts',
  'src/engine/git/pullRequests.test.ts',
  'src/engine/git/reportFiles.test.ts',
  'src/engine/git/worktrees.test.ts',
  'src/engine/holds/deferred.engine.test.ts',
  'src/engine/holds/holds.engine.test.ts',
  'src/engine/index.test.ts',
  'src/engine/intake/methods.test.ts',
  'src/engine/intake/server.test.ts',
  'src/engine/merge.engine.test.ts',
  'src/engine/orchestrator/doneReview.engine.test.ts',
  'src/engine/orchestrator/images.engine.test.ts',
  'src/engine/orchestrator/mentions.engine.test.ts',
  'src/engine/orchestrator/model.engine.test.ts',
  'src/engine/orchestrator/permissions.test.ts',
  'src/engine/orchestrator/presets.engine.test.ts',
  'src/engine/orchestrator/roleControls.test.ts',
  'src/engine/orchestrator/session.test.ts',
  'src/engine/orchestrator/updateTicket.engine.test.ts',
  'src/engine/orchestrator/wakes.engine.test.ts',
  'src/engine/processes/sweep.test.ts',
  'src/engine/proposals/answer.engine.test.ts',
  'src/engine/proposals/redirect.engine.test.ts',
  'src/engine/proposals/replace.engine.test.ts',
  'src/engine/runner/agentsWorking.test.ts',
  'src/engine/runner/fleetLimit.test.ts',
  'src/engine/runner/investigate.test.ts',
  'src/engine/runner/processSweep.test.ts',
  'src/engine/runner/pullRequests.test.ts',
  'src/engine/runner/queue.test.ts',
  'src/engine/runner/recovery.test.ts',
  'src/engine/runner/setup.test.ts',
  'src/engine/runner/ticketRunner*.test.ts',
  'src/engine/runner/unattended.test.ts',
  'src/engine/runner/usage.engine.test.ts',
  'src/engine/runtime/resolveClaude.test.ts',
  'src/engine/runtime/sdkRuntime.live.test.ts',
  'src/engine/runtime/sdkRuntime.test.ts',
  'src/engine/setup/setupCommand.test.ts',
  'src/engine/stuck/stuck.engine.test.ts',
  'src/engine/ticketFolders.engine.test.ts', // starts tickets with real git through the engine
  'src/engine/tickets/doneReadOnly.engine.test.ts',
  'src/engine/tickets/presets.engine.test.ts',
  'src/engine/tickets/promote.engine.test.ts',
  'src/engine/tickets/runSettings.engine.test.ts',
  'src/engine/workspaces.engine.test.ts',
  'src/main/mainbusCmd.test.ts'
]

export default defineConfig({
  test: {
    globals: true,
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          globals: true,
          // node:sqlite prints an ExperimentalWarning on import; keep test output clean.
          execArgv: ['--disable-warning=ExperimentalWarning'],
          include: NODE_INCLUDE,
          globalSetup: [FIXTURES_SETUP],
          exclude: [...configDefaults.exclude, ...HEAVY_TESTS],
          // Vitest requires projects with different maxWorkers to run in different groups.
          sequence: { groupOrder: 1 }
        }
      },
      {
        test: {
          name: 'engine',
          environment: 'node',
          globals: true,
          execArgv: ['--disable-warning=ExperimentalWarning'],
          include: HEAVY_TESTS,
          globalSetup: [FIXTURES_SETUP],
          maxWorkers: HEAVY_WORKERS,
          sequence: { groupOrder: 0 },
          // Real git per ticket start, several times slower while other tests run.
          testTimeout: 30_000,
          hookTimeout: 30_000
        }
      },
      {
        plugins: [react()],
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          globals: true,
          include: ['src/renderer/**/*.test.{ts,tsx}'],
          setupFiles: ['src/renderer/src/test-setup.ts'],
          sequence: { groupOrder: 1 }
        }
      }
    ]
  }
})
