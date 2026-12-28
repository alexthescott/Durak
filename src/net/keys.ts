/** Where this browser remembers its seats. By itself, because the front page needs it before the rest of the game is there. */

export const hostKey = (code: string) => `durak:host:${code}`
export const guestKey = (code: string) => `durak:guest:${code}`
export const tabKey = (code: string) => `durak:tab:${code}`

/** True when this tab was already sitting in the room, so a reload can go straight back in. */
export const wasSeated = (code: string): boolean => sessionStorage.getItem(tabKey(code)) !== null

/** True when the game was opened from the home screen, rather than in a browser. */
export const isApp = (): boolean =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
