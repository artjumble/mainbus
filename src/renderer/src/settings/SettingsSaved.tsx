import { createContext, useContext } from 'react'

/** Called after a setting saved; the Settings window shows "Saved" beside the page title. A no-op outside the window. */
export const SettingsSavedContext = createContext<() => void>(() => {})

export function useMarkSaved(): () => void {
  return useContext(SettingsSavedContext)
}
