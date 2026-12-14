import { Menu, type ContextMenuParams, type MenuItemConstructorOptions, type Session, type WebContents } from 'electron'

/** The most spelling suggestions the menu offers. */
export const MAX_SUGGESTIONS = 5

/** The parts of Electron's context-menu params the menu is built from. */
export type MenuParams = Pick<ContextMenuParams, 'isEditable' | 'misspelledWord' | 'dictionarySuggestions' | 'selectionText'> & {
  editFlags: Pick<ContextMenuParams['editFlags'], 'canUndo' | 'canRedo' | 'canCut' | 'canCopy' | 'canPaste' | 'canSelectAll'>
}

/** What the menu's items do to the page and the spellchecker; Electron's webContents and session in the app, fakes in tests. */
export interface MenuActions {
  replaceMisspelling(suggestion: string): void
  addToDictionary(word: string): void
}

/**
 * The right-click menu for what was clicked: in a text field the spelling fixes (when the word is misspelled) and
 * the edit actions; on selected text elsewhere, Copy; anywhere else none (an empty list).
 */
export function buildContextMenu(params: MenuParams, actions: MenuActions): MenuItemConstructorOptions[] {
  const flags = params.editFlags
  if (!params.isEditable) {
    return params.selectionText.trim() !== '' ? [{ role: 'copy', enabled: flags.canCopy }, { role: 'selectAll' }] : []
  }
  const items: MenuItemConstructorOptions[] = []
  const word = params.misspelledWord
  if (word) {
    const suggestions = params.dictionarySuggestions.slice(0, MAX_SUGGESTIONS)
    if (suggestions.length === 0) items.push({ label: 'No suggestions', enabled: false })
    for (const suggestion of suggestions) {
      items.push({ label: suggestion, click: () => actions.replaceMisspelling(suggestion) })
    }
    items.push({ label: 'Add to dictionary', click: () => actions.addToDictionary(word) }, { type: 'separator' })
  }
  items.push(
    { role: 'undo', enabled: flags.canUndo },
    { role: 'redo', enabled: flags.canRedo },
    { type: 'separator' },
    { role: 'cut', enabled: flags.canCut },
    { role: 'copy', enabled: flags.canCopy },
    { role: 'paste', enabled: flags.canPaste },
    { role: 'pasteAndMatchStyle', label: 'Paste as plain text', enabled: flags.canPaste },
    { role: 'selectAll', enabled: flags.canSelectAll }
  )
  return items
}

/**
 * The dictionary for a system language: its own, else one of the same language (British English for an English we
 * have none for, as Chromium does). Undefined when there is none.
 */
function dictionaryFor(available: string[], locale: string): string | undefined {
  const wanted = locale.toLowerCase()
  const base = wanted.split('-')[0]!
  const find = (name: string): string | undefined => available.find((l) => l.toLowerCase() === name)
  return find(wanted) ?? (base === 'en' ? find('en-gb') : find(base)) ?? available.find((l) => l.toLowerCase().split('-')[0] === base)
}

/**
 * The spellchecker languages to set for the system language, or null to leave them: its dictionary, whatever Chromium
 * picked (the packaged app has only the en-US locale pack, so Chromium always picks en-US). With no dictionary for it,
 * Chromium's choice stays, or en-US when it made none.
 */
export function spellCheckLanguages(current: string[], available: string[], locale: string): string[] | null {
  const match = dictionaryFor(available, locale)
  if (match) return current.length === 1 && current[0] === match ? null : [match]
  return current.length > 0 ? null : ['en-US']
}

/**
 * Shows the menu on a right-click (or the context-menu key, or Shift+F10) in the window. A click the page handled itself
 * (the board's cards) never reaches here. With `onTemplate`, a test run gets the template and no menu is shown.
 */
export function attachContextMenu(contents: WebContents, session: Session, onTemplate?: (items: MenuItemConstructorOptions[]) => void): void {
  contents.on('context-menu', (_event, params) => {
    const items = buildContextMenu(params, {
      replaceMisspelling: (s) => contents.replaceMisspelling(s),
      addToDictionary: (w) => {
        session.addWordToSpellCheckerDictionary(w)
      }
    })
    onTemplate?.(items)
    if (items.length === 0 || onTemplate) return
    Menu.buildFromTemplate(items).popup()
  })
}

/**
 * Sets the spellchecker's language from the system language. On macOS the OS spellchecker is used and the language list
 * is not applicable, so nothing is set.
 */
export function ensureSpellCheckLanguages(session: Session, locale: string, platform: NodeJS.Platform = process.platform): void {
  if (platform === 'darwin') return
  const languages = spellCheckLanguages(session.getSpellCheckerLanguages(), session.availableSpellCheckerLanguages, locale)
  if (languages) session.setSpellCheckerLanguages(languages)
}
