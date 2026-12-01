import { describe, expect, it } from 'vitest'
import { GROUND, THEME_DEFAULT, THEME_IDS, THEMES, themeOf } from './domain'

describe('the theme registry', () => {
  it('lists Light, Dark, Night Owl and Light Owl, with Light first and the default', () => {
    expect(THEMES.map((t) => [t.id, t.name, t.scheme])).toEqual([
      ['light', 'Light', 'light'],
      ['dark', 'Dark', 'dark'],
      ['night-owl', 'Night Owl', 'dark'],
      ['light-owl', 'Light Owl', 'light']
    ])
    expect(THEME_DEFAULT).toBe('light')
  })

  it('has a ground for every theme, the one each theme gives, and Light and Dark keep theirs', () => {
    expect(Object.keys(GROUND)).toEqual(THEME_IDS)
    for (const t of THEMES) expect(GROUND[t.id]).toBe(t.ground)
    expect(GROUND.light).toBe('#F4F4F1')
    expect(GROUND.dark).toBe('#1E1E1C')
    expect(GROUND['night-owl']).toBe('#011627')
  })

  it('finds a theme by id', () => {
    expect(themeOf('night-owl').name).toBe('Night Owl')
  })
})
