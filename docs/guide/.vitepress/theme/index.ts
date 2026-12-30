// VitePress's default theme without its bundled Inter font: the site loads no web fonts.
import { h } from 'vue'
import DefaultTheme from 'vitepress/theme-without-fonts'
import NotFound from './NotFound.vue'
import './style.css'

export default {
  extends: DefaultTheme,
  Layout: () => h(DefaultTheme.Layout, null, { 'not-found': () => h(NotFound) })
}
