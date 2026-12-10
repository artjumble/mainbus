export interface QuickPrompt {
  label: string
  text: string
}

/** The screen the panel sits beside: the board and other pages, or a ticket (with its number, and whether it has a report). */
export type PromptScreen = { to: 'board' } | { to: 'ticket'; number: number; hasReport: boolean }

/** Two or three prompts worth sending from this screen. */
export function quickPrompts(screen: PromptScreen): QuickPrompt[] {
  if (screen.to === 'ticket') {
    const n = screen.number
    return [
      screen.hasReport
        ? { label: 'Summarize this report', text: `Summarize the report of #${n}` }
        : { label: 'Summarize this ticket', text: `Summarize #${n}: what it is, where it stands, and what is next` },
      { label: 'Make follow-up tickets', text: `Make follow-up tickets for #${n}` }
    ]
  }
  return [
    { label: 'What needs me?', text: 'What needs me right now?' },
    { label: 'Status everywhere', text: 'Give me a short status of every workspace' }
  ]
}
