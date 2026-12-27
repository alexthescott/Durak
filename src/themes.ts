/** The settings a host can choose. How each one looks lives in ui/settings.ts. */
export const THEMES = {
  classic: 'Classic',
  bar: 'Bar',
  picnic: 'Picnic',
  dining: 'Dining room',
  mansion: 'Mansion',
} as const

export type ThemeId = keyof typeof THEMES
export const THEME_IDS = Object.keys(THEMES) as ThemeId[]

/** Themes arrive over the network and from old saves, so anything unknown means classic. */
export const asTheme = (value: unknown): ThemeId =>
  THEME_IDS.includes(value as ThemeId) ? (value as ThemeId) : 'classic'

/**
 * The decks. `match` goes with whichever table is chosen. How they look is in ui/decks.ts. The ids are
 * older than the designs, and have to stay as they are for saved rooms.
 */
export const DECKS = {
  match: 'Match the table',
  violet: 'Jester',
  crimson: 'Sunburst',
  sky: 'Daisies',
  porcelain: 'Porcelain',
  midnight: 'Black and gold',
} as const

export type DeckId = keyof typeof DECKS
export const DECK_IDS = Object.keys(DECKS) as DeckId[]
export const asDeck = (value: unknown): DeckId => (DECK_IDS.includes(value as DeckId) ? (value as DeckId) : 'match')
