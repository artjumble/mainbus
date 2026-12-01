import { GROUND, THEME_DEFAULT, themeOf, type ThemeId } from '../shared/domain'

/** What WindowTheme needs of Electron's nativeTheme. */
export interface NativeThemePort {
  themeSource: 'system' | 'light' | 'dark'
}

/** What WindowTheme needs of the window. */
export interface ThemedWindow {
  setBackgroundColor(color: string): void
  isDestroyed(): boolean
}

/** The window's ground for a theme. */
export function windowBackground(theme: ThemeId): string {
  return GROUND[theme]
}

/**
 * Keeps the window frame, native menus and the window's own background in the chosen theme.
 * nativeTheme.themeSource takes the theme's scheme, so the frame follows it and the page's prefers-color-scheme agrees.
 */
export class WindowTheme {
  private theme: ThemeId = THEME_DEFAULT

  constructor(
    private readonly native: NativeThemePort,
    private readonly window: () => ThemedWindow | null
  ) {}

  apply(theme: ThemeId): void {
    this.theme = theme
    this.native.themeSource = themeOf(theme).scheme
    const win = this.window()
    if (win && !win.isDestroyed()) win.setBackgroundColor(this.background())
  }

  /** The ground the window should show now; a new window is created with it, so there is no flash on launch. */
  background(): string {
    return windowBackground(this.theme)
  }
}
