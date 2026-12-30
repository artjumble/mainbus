import { defineConfig } from 'vitepress'
import { sidebar } from './sidebar.mts'

export default defineConfig({
  title: 'Mainbus',
  lang: 'en-US',
  // Replaces VitePress's default, "A VitePress site", in the site data. Each page's own description is the one shown.
  description: 'The user guide for Mainbus, a desktop app that runs Claude Code agents from a ticket board.',
  // Served at mainbus.app/docs/, from the marketing site's folder.
  base: '/docs/',
  outDir: '../../site/docs',
  cleanUrls: true,
  // Light only: no dark theme and no switch.
  appearance: false,
  // The default code colors are below 4.5:1 for some words (orange and red on white).
  markdown: { theme: 'github-light-high-contrast' },
  themeConfig: {
    search: { provider: 'local' },
    nav: [{ text: 'mainbus.app', link: 'https://mainbus.app/' }],
    sidebar,
    editLink: { pattern: 'https://github.com/artjumble/mainbus/edit/main/docs/guide/:path' },
  },
})
