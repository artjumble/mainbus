import { defineConfig } from 'vitepress'
import { sidebar } from './sidebar.mts'

export default defineConfig({
  title: 'Mainbus',
  lang: 'en-US',
  // Served at mainbus.app/docs/, from the marketing site's folder.
  base: '/docs/',
  outDir: '../../site/docs',
  cleanUrls: true,
  // Light only: no dark theme and no switch.
  appearance: false,
  themeConfig: {
    search: { provider: 'local' },
    nav: [{ text: 'mainbus.app', link: 'https://mainbus.app/' }],
    sidebar,
    editLink: { pattern: 'https://github.com/artjumble/mainbus/edit/main/docs/guide/:path' },
  },
})
