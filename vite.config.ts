import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { THEME_IDS, THEMES } from './src/themes'

const SITE = 'https://alexthescott.github.io/Durak/'

/**
 * The same page again for every table, at `invite/bar/` and so on, for links to a room. Chat apps never get to see
 * the room code, because it comes after the #. This way they can still tell an invite from a link to the game, and
 * show the table that was chosen.
 */
const invitePages: Plugin = {
  name: 'invite-pages',
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = bundle['index.html']
    if (page?.type !== 'asset') return this.error('There is no page to make the invites from')
    for (const theme of THEME_IDS) {
      let html = String(page.source)
      const swap = (from: string, to: string) => {
        if (!html.includes(from)) this.error(`The page has no ${from}`)
        html = html.replaceAll(from, to)
      }
      swap('<base href="./" />', '<base href="../../" />')
      swap('content="Come and play Durak"', 'content="You\'re invited to play Durak"')
      swap('content="A card game for', 'content="Open this link to join the room. A card game for')
      swap(`content="${SITE}"`, `content="${SITE}invite/${theme}/"`)
      swap(`${SITE}preview.jpg`, `${SITE}invite/${theme}/picture.jpg`)
      swap('Cards in play on a dark marble table by candlelight', `Cards in play at the ${THEMES[theme]} table`)
      this.emitFile({ type: 'asset', fileName: `invite/${theme}/index.html`, source: html })
    }
  },
}

export default defineConfig({
  // Relative URLs, so the site works from any path GitHub Pages serves it at.
  base: './',
  plugins: [invitePages],
  build: { chunkSizeWarningLimit: 1200 },
})
