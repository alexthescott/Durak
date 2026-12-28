/** What people can say to each other across the table. A fixed list, so nobody has to moderate anything. */
export const REACTIONS = {
  laugh: { face: '😂', name: 'Laugh', does: 'laughs' },
  groan: { face: '😩', name: 'Groan', does: 'groans' },
  gasp: { face: '😱', name: 'Gasp', does: 'gasps' },
  clap: { face: '👏', name: 'Slow clap', does: 'claps slowly' },
  cheers: { face: '🍺', name: 'Cheers', does: 'raises a glass' },
  hurry: { face: '⏳', name: 'Hurry up', does: 'says to hurry up' },
} as const
export type Reaction = keyof typeof REACTIONS
export const REACTION_IDS = Object.keys(REACTIONS) as Reaction[]
/** They arrive over the network, so they can be anything. */
export const asReaction = (value: unknown): Reaction | undefined => REACTION_IDS.find((id) => id === value)

/** Nobody gets to react more often than this, in milliseconds. */
export const REACT_EVERY = 1_000
