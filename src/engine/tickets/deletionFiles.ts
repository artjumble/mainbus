import fs from 'node:fs/promises'
import path from 'node:path'
import type { Ticket, Workspace } from '../../shared/domain'
import { attachmentFoldersFor, scratchPathFor, type HomePaths } from '../home'
import type { TicketDeletionRepo } from '../store/ticketDeletion'

type RemoveDir = (dir: string) => Promise<void>

/** True for a real folder that is not a link. */
async function isRealDir(p: string): Promise<boolean> {
  const stat = await fs.lstat(p).catch(() => null)
  return stat !== null && stat.isDirectory() && !stat.isSymbolicLink()
}

/** Whether a path is one Mainbus makes for the ticket with this number: `<number>` (attachments) or `<number>-<name>` (scratch). */
function madeForNumber(p: string, number: number, kind: 'attachments' | 'scratch'): boolean {
  const name = path.basename(p)
  return kind === 'attachments' ? name === String(number) : name.startsWith(`${number}-`)
}

/**
 * The files of a ticket outside its folder: its attachments folder (`attachments\<slug>\<number>`) and its scratch folders
 * (`scratch\<slug>\<number>-*`, in the data home and in the ticket folders location). Only real folders Mainbus made for this
 * number; never a link, never anything else in the same parent.
 */
export async function locateTicketFiles(
  homePaths: HomePaths,
  currentPaths: () => Promise<HomePaths>,
  ws: Workspace,
  ticket: Ticket
): Promise<{ attachmentsPath: string | null; scratchPaths: string[] }> {
  const attachments = path.join(attachmentFoldersFor(homePaths, ws.slug), String(ticket.number))
  const found = new Map<string, string>()
  const add = (p: string): void => {
    found.set(process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p), p)
  }
  if (ticket.worktreePath !== null) add(scratchPathFor(homePaths, ticket.worktreePath))
  for (const roots of [homePaths, await currentPaths()]) {
    const parent = path.join(roots.scratch, ws.slug)
    for (const name of await fs.readdir(parent).catch(() => [] as string[])) {
      if (name.startsWith(`${ticket.number}-`)) add(path.join(parent, name))
    }
  }
  const scratchPaths: string[] = []
  for (const p of found.values()) if (await isRealDir(p)) scratchPaths.push(p)
  return { attachmentsPath: (await isRealDir(attachments)) ? attachments : null, scratchPaths }
}

/**
 * Removes the files the deleted tickets still have (their attachments and scratch folders), marking each kind done as it goes.
 * A failure leaves that kind recorded for the next launch. Returns how many tickets still have files.
 */
export async function finishDeletions(repo: TicketDeletionRepo, removeDir: RemoveDir, warn: (m: string) => void = () => {}, only?: string): Promise<number> {
  let left = 0
  for (const d of await repo.withFilesLeft()) {
    if (only !== undefined && d.ticketId !== only) continue
    let failed = false
    if (d.attachmentsPath !== null) {
      try {
        if (madeForNumber(d.attachmentsPath, d.number, 'attachments') && (await isRealDir(d.attachmentsPath))) await removeDir(d.attachmentsPath)
        await repo.filesRemoved(d.ticketId, 'attachments')
      } catch (err) {
        failed = true
        warn(`Mainbus could not remove ${d.attachmentsPath}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (d.scratchPaths.length > 0) {
      let all = true
      for (const p of d.scratchPaths) {
        try {
          if (madeForNumber(p, d.number, 'scratch') && (await isRealDir(p))) await removeDir(p)
        } catch (err) {
          all = false
          warn(`Mainbus could not remove ${p}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (all) await repo.filesRemoved(d.ticketId, 'scratch')
      else failed = true
    }
    if (failed) left++
  }
  return left
}
