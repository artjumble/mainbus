import fs from 'node:fs/promises'
import path from 'node:path'
import type { FileInfo } from '../shared/api'

/** What the engine does with a file: the app passes Electron's shell; tests pass fakes. */
export interface FileShell {
  openPath(path: string): Promise<void>
  showItem(path: string): void
}

/** Kinds a default handler only shows. Anything else (scripts, programs, shortcuts) is revealed, never run. */
const OPENABLE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.md', '.txt', '.log', '.pdf', '.csv', '.json'])
const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
export const PREVIEW_MAX_BYTES = 2 * 1024 * 1024
const MAX_PATHS = 40

const within = (root: string, target: string): boolean => {
  const rel = path.relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/**
 * Resolves the file paths in the orchestrator's text, which is untrusted, to files the person can open: only files that
 * exist inside the workspaces' repos, the ticket folders or the orchestrator's folder, with symlinks followed.
 */
export class Files {
  constructor(
    private readonly deps: {
      /** The roots a file may be in, and the repo a relative path is looked for in first (by workspace id). */
      roots: () => Promise<{ roots: string[]; repos: { id: string; path: string }[] }>
      shell: FileShell
    }
  ) {}

  private async real(p: string): Promise<string | null> {
    try {
      return await fs.realpath(p)
    } catch {
      return null
    }
  }

  /** The file's real path if it is a file inside the roots. */
  private async allowed(input: string, workspaceId?: string): Promise<string | null> {
    if (typeof input !== 'string' || input === '' || input.length > 500 || input.includes('\0')) return null
    const { roots, repos } = await this.deps.roots()
    const realRoots = (await Promise.all(roots.map((r) => this.real(r)))).filter((r): r is string => r !== null)
    const candidates = path.isAbsolute(input)
      ? [input]
      : [...repos.filter((r) => r.id === workspaceId), ...repos.filter((r) => r.id !== workspaceId)].map((r) => path.resolve(r.path, input))
    for (const c of candidates) {
      const real = await this.real(c)
      if (real === null || !realRoots.some((r) => within(r, real))) continue
      const stat = await fs.stat(real).catch(() => null)
      if (stat?.isFile()) return real
    }
    return null
  }

  async resolve(inputs: string[], workspaceId?: string): Promise<FileInfo[]> {
    return Promise.all(
      inputs.slice(0, MAX_PATHS).map(async (input) => {
        const real = await this.allowed(input, workspaceId)
        const ext = real === null ? '' : path.extname(real).toLowerCase()
        return { input, path: real, isImage: ext in IMAGE_TYPES, canOpen: OPENABLE.has(ext) }
      })
    )
  }

  /** A small image as a data URL; null for anything else. */
  async preview(input: string): Promise<string | null> {
    const real = await this.allowed(input)
    if (real === null) return null
    const type = IMAGE_TYPES[path.extname(real).toLowerCase()]
    if (type === undefined) return null
    const stat = await fs.stat(real)
    if (stat.size > PREVIEW_MAX_BYTES) return null
    return `data:${type};base64,${(await fs.readFile(real)).toString('base64')}`
  }

  /** Opens an allowed file that is safe to open; reveals any other in its folder. */
  async open(input: string): Promise<void> {
    const real = await this.allowed(input)
    if (real === null) throw new Error("That file isn't in a workspace or a ticket folder")
    if (OPENABLE.has(path.extname(real).toLowerCase())) await this.deps.shell.openPath(real)
    else this.deps.shell.showItem(real)
  }

  async reveal(input: string): Promise<void> {
    const real = await this.allowed(input)
    if (real === null) throw new Error("That file isn't in a workspace or a ticket folder")
    this.deps.shell.showItem(real)
  }
}
