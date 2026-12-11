import { createRequire } from 'node:module'

// Electron 45 has no postinstall: requiring it downloads and extracts the binary if it is missing. In a fresh folder
// the parallel workers would all do that at once and fail at launch, so do it once here, before any worker starts.
export default function globalSetup(): void {
  createRequire(import.meta.url)('electron')
}
