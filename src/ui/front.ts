/** Where the game begins. The front page comes first, and everything else once people can use it. */
import '@fontsource-variable/podkova'
import './style.css'
import { hostKey, isApp, wasSeated } from '../net/keys'
import { layBackdrop } from './backdrop'
import { orderEarly } from './easel'
import { codeInUrl, openHome, showOpening } from './home'
import type { Door } from './home'

const invited = codeInUrl()
/** Whether it begins with the front page. Someone who already has a seat goes straight back to it. */
const atHome = invited ? !wasSeated(invited) && localStorage.getItem(hostKey(invited)) === null : !isApp()

const door: Door = {
  host: (name) => {
    showOpening()
    void game.then((rest) => rest?.host(name))
  },
  join: (code, name) => {
    showOpening(code)
    void game.then((rest) => rest?.join(code, name))
  },
  learn: () => void game.then((rest) => rest?.learn()),
}
if (atHome) openHome(door)
else if (invited) showOpening(invited)

const game: Promise<Door | null> = import('./main').then(({ start }) => start(atHome)).catch((err: unknown) => {
  console.error(err)
  openHome(door, 'The game did not load. Check your connection and reload the page.')
  return null
})
// Without a picture of it, the table behind the form has to be drawn, and its cloth takes longest.
if (!atHome || !layBackdrop()) orderEarly()
