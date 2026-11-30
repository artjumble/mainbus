import { z } from 'zod'
import { PRESET_NAME_MAX, type Effort, type RunSettings } from '../../shared/domain'
import {
  EFFORTS,
  EXTRA_INSTRUCTIONS_MAX,
  modelAllowed,
  modelOptions,
  resolveModelEffort,
  sameRoleName
} from '../../shared/models'
import type { StartLineupPayload, StartLineupResult, StartRolePlan } from '../../shared/proposals'
import { applyRunSettings, findPreset, presetNames, presetRunSettings } from '../../shared/runSettings'
import { blockerTag, notDoneYetText } from '../../shared/dependencies'
import { listJoin } from './createTickets'
import { parsePayload, ProposalInvalid, type ProposalKind } from './kind'

/** One of the offered models, read when a payload is checked: the list comes from the user's `claude`. */
const modelSchema = z.string().superRefine((model, ctx) => {
  const values = modelOptions().map((o) => o.value)
  if (!values.includes(model)) ctx.addIssue({ code: 'custom', message: `Invalid option: expected one of ${values.map((v) => JSON.stringify(v)).join('|')}` })
})
const effortSchema = z.enum(EFFORTS as [Effort, ...Effort[]])
const extraSchema = z.string().max(EXTRA_INSTRUCTIONS_MAX, `must be at most ${EXTRA_INSTRUCTIONS_MAX} characters`)

const proposeSchema = z.strictObject({
  ticket: z.number().int().positive(),
  roles: z
    .array(z.strictObject({ role: z.string().min(1), model: modelSchema.optional(), effort: effortSchema.optional() }))
    .min(1, 'must have at least 1 role')
    .optional(),
  extraInstructions: extraSchema.optional(),
  /** A preset of the workspace, by name: it decides this start's roles, as saved run settings would. */
  preset: z.string().trim().min(1).max(PRESET_NAME_MAX).optional()
})

const overrideSchema = z.strictObject({
  roles: z
    .array(z.strictObject({ roleId: z.string(), model: z.string(), effort: effortSchema }))
    .min(1, 'tick at least one role'),
  extraInstructions: extraSchema.default('')
})

/** Trimmed, or null when blank. */
function extraText(text: string | undefined): string | null {
  const trimmed = text?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

/** "Planner (opus, high), Implementer (sonnet, medium)". */
function rolesText(roles: { name: string; model: string; effort: Effort }[]): string {
  return listJoin(roles.map((r) => `${r.name} (${r.model}, ${r.effort})`))
}

/**
 * Starting a ticket with some or all of the lineup's roles, each with a model and effort. Each role's model and
 * effort are resolved when proposed (the ticket's saved run settings, else its own lineup setting, else the
 * orchestrator's choice, else the defaults) and stored, so the card shows exactly what will run.
 */
export const startLineup: ProposalKind<StartLineupPayload, StartLineupResult> = {
  label: 'start a ticket',
  atomicWithResult: false,
  evidenceKey: 'reason',

  async propose(input, turn, ctx) {
    const p = parsePayload(proposeSchema, input)
    const ticket = await ctx.ticketByNumber(turn.workspaceId, p.ticket)
    if (!ticket) throw new ProposalInvalid(`ticket: there is no ticket #${p.ticket}`)
    const why = await ctx.whyNotStartable(ticket)
    if (why !== null) throw new ProposalInvalid(`ticket: ${why}`)
    const open = (await ctx.openBlockers?.(ticket)) ?? []
    const userAsked = turn.origin === 'drag' || turn.origin === 'button'
    if (open.length > 0 && !userAsked) {
      const names = open.map((b) => `${blockerTag(b)} ${JSON.stringify(b.title)}`).join(', ')
      const dropped = open.some((b) => b.wontDo)
      throw new ProposalInvalid(
        `ticket: #${ticket.number} is blocked by ${names}, which ${open.length === 1 ? "isn't" : "aren't"} Done${dropped ? " (a won't do ticket never will be; only the user can remove it as a blocker)" : ''}; don't propose starting it until its blockers are Done`
      )
    }
    const lineup = await ctx.lineup(turn.workspaceId, ticket.kind)
    if (lineup.length === 0) throw new ProposalInvalid('roles: this workspace has no roles')

    const chosen = new Map<string, { model?: string; effort?: Effort }>()
    const listed: { role: string; model?: string; effort?: Effort }[] = p.roles ?? lineup.map((role) => ({ role: role.name }))
    for (const r of listed) {
      const role = lineup.find((l) => sameRoleName(l.name, r.role))
      if (!role) {
        const names = lineup.map((l) => JSON.stringify(l.name)).join(', ')
        throw new ProposalInvalid(`roles: there is no role ${JSON.stringify(r.role)} in the lineup; its roles are ${names}`)
      }
      if (chosen.has(role.id)) throw new ProposalInvalid(`roles: ${role.name} is listed twice`)
      chosen.set(role.id, r)
    }

    // The user's saved run settings win: their roles run (the orchestrator's list only gives those roles a model and
    // effort), and their model, effort and extra instructions beat the orchestrator's.
    // A preset acts the same way for this start only: it is not saved on the ticket (update_ticket's preset does that).
    let settings: RunSettings | null = ticket.runSettings
    let preset: StartLineupPayload['preset']
    if (p.preset !== undefined) {
      if (ticket.kind === 'investigate') throw new ProposalInvalid('preset: presets are for Change tickets')
      if (p.roles !== undefined || p.extraInstructions !== undefined) {
        throw new ProposalInvalid('preset: a preset sets the roles and instructions; leave out roles and extraInstructions, or leave out the preset')
      }
      if (ticket.runSettings !== null) {
        throw new ProposalInvalid(`preset: #${ticket.number} has saved run settings, which decide its roles; use update_ticket's preset to change them`)
      }
      const presets = (await ctx.presets?.(turn.workspaceId)) ?? []
      const found = findPreset(presets, p.preset)
      if (!found) {
        throw new ProposalInvalid(`preset: there is no preset ${JSON.stringify(p.preset)} in this workspace; its presets are ${presetNames(presets)}`)
      }
      const resolved = presetRunSettings(found, lineup)
      settings = resolved.settings
      preset = { name: found.name, notices: resolved.notices }
    }
    const saved = applyRunSettings(settings, lineup).options
    const runs = (id: string): boolean => (saved.roleIds ? saved.roleIds.includes(id) : chosen.has(id))

    // In lineup order, whatever order the orchestrator listed them in.
    const roles: StartRolePlan[] = lineup
      .filter((role) => runs(role.id))
      .map((role) => {
        const resolved = resolveModelEffort(role, { user: saved.roles?.[role.id], proposed: chosen.get(role.id) })
        return { roleId: role.id, name: role.name, ...resolved }
      })
    const extraInstructions = saved.extraInstructions ?? extraText(p.extraInstructions)
    return {
      ticketId: ticket.id,
      number: ticket.number,
      title: ticket.title,
      roles,
      extraInstructions,
      ...(preset ? { preset } : {}),
      // The user asked for it: the card says it is blocked, and confirming starts it anyway.
      ...(open.length > 0 ? { blockedBy: open.map((b) => ({ number: b.number, title: b.title, ...(b.wontDo ? { wontDo: true } : {}) })) } : {})
    }
  },

  override(stored, input) {
    const o = parsePayload(overrideSchema, input)
    const seen = new Set<string>()
    for (const r of o.roles) {
      const plan = stored.roles.find((s) => s.roleId === r.roleId)
      if (!plan) throw new ProposalInvalid(`roles: ${JSON.stringify(r.roleId)} is not a role of this proposal`)
      if (seen.has(r.roleId)) throw new ProposalInvalid(`roles: ${plan.name} is listed twice`)
      seen.add(r.roleId)
      if (!modelAllowed(plan, r.model)) throw new ProposalInvalid(`roles: ${plan.name} has an unknown model`)
    }
    return {
      ...stored,
      // In the proposal's order, which is the lineup's.
      roles: stored.roles
        .filter((s) => seen.has(s.roleId))
        .map((s) => {
          const r = o.roles.find((x) => x.roleId === s.roleId)!
          return { ...s, model: r.model, effort: r.effort, source: 'user' }
        }),
      extraInstructions: extraText(o.extraInstructions)
    }
  },

  async execute(p, target, ctx) {
    const ws = await ctx.workspace(target.workspaceId)
    if (!ws || ws.id !== target.workspaceId) throw new Error('The workspace it was proposed for was removed')
    const ticket = await ctx.ticketByNumber(ws.id, p.number)
    if (!ticket || ticket.id !== p.ticketId) throw new Error(`Ticket #${p.number} no longer exists`)
    const why = await ctx.whyNotStartable(ticket)
    if (why !== null) throw new Error(why)
    const open = (await ctx.openBlockers?.(ticket)) ?? []
    if (open.length > 0 && p.blockedBy === undefined) {
      throw new Error(`#${ticket.number} is blocked now: ${notDoneYetText(open)}`)
    }
    // The values on the card go in as the user's choice for this start, so the run uses exactly them even if
    // a role's own setting changed since; they are not resolved again.
    await ctx.startTicket(p.ticketId, {
      roleIds: p.roles.map((r) => r.roleId),
      roles: Object.fromEntries(p.roles.map((r) => [r.roleId, { model: r.model, effort: r.effort }])),
      ...(p.extraInstructions !== null ? { extraInstructions: p.extraInstructions } : {})
    })
    return {
      ticketId: p.ticketId,
      number: p.number,
      title: p.title,
      roles: p.roles.map((r) => ({ name: r.name, model: r.model, effort: r.effort }))
    }
  },

  outcome(r) {
    return `Started #${r.number} ${JSON.stringify(r.title)} with ${rolesText(r.roles)}.`
  }
}
