// The guide's pages, in reading order. `/` is index.md, `/start/install` is start/install.md.
// scripts/site/checkGuide.mjs reads this too: every page must be listed here.
export const sidebar: { text: string; items: { text: string; link: string }[] }[] = [
  {
    text: 'Start here',
    items: [
      { text: 'What Mainbus is', link: '/' },
      { text: 'Install', link: '/start/install' },
      { text: 'Your first ticket', link: '/start/first-ticket' },
      { text: 'Core concepts', link: '/start/concepts' },
    ],
  },
  {
    text: 'Working with tickets',
    items: [
      { text: 'Writing a good ticket', link: '/tickets/writing' },
      { text: 'Answering agents', link: '/tickets/answering' },
      { text: 'Reviewing and merging', link: '/tickets/review-and-merge' },
    ],
  },
  {
    text: 'Safety and data',
    items: [{ text: 'Permissions and the guard', link: '/safety/permissions' }],
  },
  {
    text: 'Help',
    items: [{ text: 'Troubleshooting', link: '/help/troubleshooting' }],
  },
]
