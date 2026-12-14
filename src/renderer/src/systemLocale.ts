/**
 * The locale to format dates in: the OS display language, as the main process reported it. Chromium's own default is
 * en-US whatever the system says, because the packaged app ships no other locale pack (electron-builder.yml). Undefined,
 * which means that default, when there is none or `Intl` can't read it (a Linux system can report "C").
 */
export function systemLocale(): string | undefined {
  const language = typeof window === 'undefined' ? undefined : window.mainbus?.systemLanguage
  if (!language) return undefined
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(language)[0]
  } catch {
    return undefined
  }
}
