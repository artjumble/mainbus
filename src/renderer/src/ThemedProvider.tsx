import { CodeHighlightAdapterProvider } from '@mantine/code-highlight'
import { MantineProvider, type MantineProviderProps } from '@mantine/core'
import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import type { ThemeId } from '../../shared/domain'
import { onEngineEvent } from './api'
import { highlightAdapter } from './code/highlighter'
import { mantineThemes } from './theme'

/**
 * The app's MantineProvider, in the theme of the Theme setting. A change to the setting applies at once.
 * `initial` is the setting as read before the first paint, so the page starts in the right theme. The theme in use is
 * on the root element as `data-mainbus-theme`.
 */
export function ThemedProvider({
  initial,
  env,
  children
}: {
  initial: ThemeId
  env?: MantineProviderProps['env']
  children: ReactNode
}): ReactElement {
  const [id, setId] = useState(initial)
  useEffect(
    () =>
      onEngineEvent((e) => {
        if (e.type === 'theme.changed') setId(e.theme)
      }),
    []
  )
  const { scheme, theme, cssVariablesResolver } = mantineThemes[id]
  useEffect(() => {
    document.documentElement.dataset['mainbusTheme'] = id
  }, [id])
  return (
    // The default too, so Mantine's first, pre-paint pass already sets this scheme rather than light.
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme={scheme} forceColorScheme={scheme} env={env}>
      <CodeHighlightAdapterProvider adapter={highlightAdapter}>{children}</CodeHighlightAdapterProvider>
    </MantineProvider>
  )
}
