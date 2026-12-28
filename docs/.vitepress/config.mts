import { defineConfig } from 'vitepress';

const base = process.env.BASE_PATH || '/ghorbit/';

export default defineConfig({
  title: 'ghorbit',
  description: 'Self-hosted GitHub operations command center & PWA — standalone or paired with Orbit.',
  base,
  cleanUrls: true,
  lastUpdated: true,
  appearance: 'dark',
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}logo.svg` }],
    ['meta', { name: 'theme-color', content: '#0b0f17' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:title', content: 'ghorbit — Self-Hosted GitHub Operations Command Center' }],
    ['meta', { property: 'og:description', content: 'Self-hosted GitHub operations command center & PWA — standalone or paired with Orbit.' }]
  ],
  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'ghorbit',
    nav: [
      { text: 'Guide', link: '/guide/what-is-ghorbit', activeMatch: '/guide/' },
      { text: 'Architecture', link: '/architecture/overview', activeMatch: '/architecture/' },
      { text: 'Deploy', link: '/SETUP_WITH_ORBIT', activeMatch: '/SETUP_WITH_ORBIT' },
      { text: 'Reference', link: '/reference/configuration', activeMatch: '/reference/' },
      { text: 'Orbit', link: 'https://johnan.github.io/orbit/' }
    ],
    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'What is ghorbit?', link: '/guide/what-is-ghorbit' },
          { text: 'Getting Started', link: '/guide/getting-started' },
          { text: 'Using ghorbit', link: '/guide/using-ghorbit' },
          { text: 'Orbit Integration', link: '/guide/orbit-integration' }
        ]
      },
      {
        text: 'Architecture & Security',
        items: [
          { text: 'System Architecture', link: '/architecture/overview' }
        ]
      },
      {
        text: 'Deployment',
        items: [
          { text: 'Deploying Alongside Orbit', link: '/SETUP_WITH_ORBIT' }
        ]
      },
      {
        text: 'Reference',
        items: [
          { text: 'Configuration & API', link: '/reference/configuration' }
        ]
      }
    ],
    socialLinks: [
      { icon: 'github', link: 'https://github.com/JohNan/ghorbit' }
    ],
    footer: {
      message: 'Self-hosted GitHub operations command center · License pending selection prior to public release.',
      copyright: 'Copyright © 2026 JohNan / ghorbit Contributors'
    },
    search: {
      provider: 'local'
    },
    outline: {
      level: [2, 3]
    }
  }
});
