/**
 * The lesson on how to play: what each page says, and what happens on the table meanwhile. The moves
 * go through the same engine as a real game, so the lesson can't show anything the rules don't allow.
 */
import { fullDeck } from '../engine/cards'
import type { Card } from '../engine/cards'
import { endTake, play, tableRanks } from '../engine/game'
import type { Action, Game } from '../engine/game'

/** Clockwise, so Anna is on your left and Vera on your right. */
export const WHO = ['you', 'anna', 'boris', 'vera'] as const
export type Who = (typeof WHO)[number]
export const NAMES: Record<Who, string> = { you: 'You', anna: 'Anna', boris: 'Boris', vera: 'Vera' }

interface Move {
  /** Nobody plays when the time to add cards runs out. */
  by: Who | null
  /** The card played, if it is one. */
  card?: Card
  run: (game: Game) => Game
}

export interface Page {
  id: string
  chapter: string
  title: string
  /** Paragraphs. A card in braces, like {Hearts2}, is shown as its rank and suit. */
  text: string[]
  /** A list to follow in order, after the text. */
  steps?: string[]
  /** Sets up a new position. Otherwise the page carries on from the one before. */
  start?: () => Game
  /** Shows the cards being dealt. */
  deal?: true
  /** Played one by one while the page is read. */
  moves?: Move[]
}

const move = (by: Who, action: (game: Game) => Action, card?: Card): Move => ({
  by, run: (game) => play(game, by, action(game)), ...(card && { card }),
})
const attack = (by: Who, card: Card) => move(by, (g) => ({ type: 'attack', bout: g.bout, card, defender: g.defender }), card)
const defend = (by: Who, card: Card, target: Card) => move(by, (g) => ({ type: 'defend', bout: g.bout, card, target }), card)
const bounce = (by: Who, card: Card, to: Who) => move(by, (g) => ({ type: 'bounce', bout: g.bout, card, to }), card)
const take = (by: Who) => move(by, (g) => ({ type: 'take', bout: g.bout }))
const done = (by: Who) => move(by, (g) => ({ type: 'done', bout: g.bout, ranks: tableRanks(g.table).size, defender: g.defender }))
const swap = (by: Who, card: Card) => move(by, () => ({ type: 'swap' }), card)
const timeUp: Move = { by: null, run: endTake }

/** `hands` go round from you. `deck` counts the face-up card too, and `draws` are the first to come off it. */
function position(
  attacker: Who, trumpCard: Card, deck: number, hands: [Card[], Card[], Card[], Card[]], draws: Card[] = [], bout = 2,
): Game {
  const used = new Set([...hands.flat(), ...draws, ...(deck > 0 ? [trumpCard] : [])])
  const rest = fullDeck().filter((c) => !used.has(c))
  const under = Math.max(0, deck - 1 - draws.length)
  const start = WHO.indexOf(attacker)
  return {
    trumpCard,
    deck: deck > 0 ? [trumpCard, ...rest.slice(0, under), ...[...draws].reverse()] : [],
    discard: rest.slice(under),
    players: WHO.map((id, i) => ({ id, hand: hands[i]!, done: false })),
    bout,
    attacker,
    defender: [1, 2, 3].map((i) => (start + i) % 4).filter((i) => hands[i]!.length > 0).map((i) => WHO[i]!)[0]!,
    table: [],
    finished: deck > 0 ? [] : WHO.filter((_, i) => hands[i]!.length === 0),
  }
}

const firstDeal = (): Game => position('vera', 'Hearts12', 28, [
  ['Clubs6', 'Spades9', 'Clubs10', 'Hearts2', 'Hearts5', 'Hearts11'],
  ['Clubs4', 'Clubs8', 'Spades10', 'Spades11', 'Clubs13', 'Hearts7'],
  ['Diamonds4', 'Diamonds7', 'Clubs9', 'Diamonds11', 'Diamonds12', 'Hearts8'],
  ['Spades3', 'Diamonds5', 'Clubs7', 'Spades8', 'Clubs12', 'Spades13'],
], [
  'Spades5', 'Diamonds6', 'Diamonds8', 'Spades12', 'Spades14', 'Diamonds10',
  'Diamonds3', 'Diamonds13', 'Clubs14',
], 1)

const SETUP = 'Setting up'
const FIGHT = 'Attack and defence'
const TAKING = 'Taking the cards'
const BOUNCING = 'Bouncing'
const ENDING = 'The end of the game'
const REAL = 'At your own table'

export const PAGES: Page[] = [
  {
    id: 'aim', chapter: SETUP, title: "Don't be the fool",
    text: [
      'Durak is Russian for fool. Nobody wins: two to six people race to get rid of their cards, and the last one still holding any is the durak.',
      'Here Boris is the durak, so he gets the cap.',
    ],
    start: () => ({
      ...position('boris', 'Hearts2', 0, [[], [], ['Clubs6', 'Diamonds9', 'Spades11'], []]),
      finished: ['vera', 'you', 'anna'], defender: 'boris', over: { durak: 'boris' },
    }),
  },
  {
    id: 'deal', chapter: SETUP, title: 'Deal six cards each',
    text: [
      'Take an ordinary pack of 52 cards, without the jokers. In every suit the 2 is the lowest card and the ace is the highest.',
      "Shuffle, and deal everyone six cards face down. Look at your own, and don't show them to anyone.",
      'Here Anna sits on your left, Boris across from you and Vera on your right. The number after each name is how many cards they hold.',
    ],
    start: firstDeal, deal: true,
  },
  {
    id: 'trump', chapter: SETUP, title: 'The trump suit',
    text: [
      'Turn the next card face up. Its suit is the trump suit for the whole game. This one is the {Hearts12}, so hearts are trumps, and they are stronger than all the other suits.',
      'Put the rest of the pack face down on top, so that half of the trump card shows. That is the deck you draw from, and the trump card is the last one to be drawn.',
    ],
  },
  {
    id: 'first', chapter: SETUP, title: 'Who goes first',
    text: [
      'The player with the lowest card attacks first. Ask around the table: who has a 2? A 3?',
      "Trumps count as higher than everything else, so your {Hearts2} isn't low. Nobody has another 2, and Vera has the {Spades3}, so she starts. If two players tie, pick one of them at random.",
    ],
  },
  {
    id: 'attack', chapter: FIGHT, title: 'Attacking',
    text: [
      'You always attack the player on your left. For Vera that is you, so you are the defender.',
      'She opens with one card, face up in the middle. It can be any card she likes, not just her lowest. She picks the {Clubs7}.',
    ],
    moves: [attack('vera', 'Clubs7')],
  },
  {
    id: 'defend', chapter: FIGHT, title: 'Beating a card',
    text: [
      'Beat a card with a higher card of the same suit. Lay yours across it, so that both can be seen.',
      'Your {Clubs10} beats the {Clubs7}. The {Clubs6} would be too low, and the {Spades9} is the wrong suit.',
    ],
    moves: [defend('you', 'Clubs10', 'Clubs7')],
  },
  {
    id: 'add', chapter: FIGHT, title: 'Joining the attack',
    text: [
      "Everyone except the defender can add cards, as long as the rank is already on the table. It doesn't matter whether that card was attacking or defending. Right now that means sevens and tens.",
      'Nobody waits for a turn. Boris adds the {Diamonds7}, and you have to beat that one too.',
    ],
    moves: [attack('boris', 'Diamonds7')],
  },
  {
    id: 'trumping', chapter: FIGHT, title: 'Beating a card with a trump',
    text: [
      'You have no higher diamond, but any trump beats any card of another suit, even a 2 against an ace. Your {Hearts5} beats the {Diamonds7}.',
      'You can attack with trumps too, and only a higher trump beats a trump. Anna adds the {Hearts7}. Your {Hearts2} is too low for it, so you play the {Hearts11}.',
    ],
    moves: [defend('you', 'Hearts5', 'Diamonds7'), attack('anna', 'Hearts7'), defend('you', 'Hearts11', 'Hearts7')],
  },
  {
    id: 'held', chapter: FIGHT, title: 'Holding off the attack',
    text: [
      'Everything is beaten, and the others all say they are done. The cards go face down on a discard pile and are out of the game. Because you held the attack off, you attack next.',
      'If a new rank is played after you said you were done, you can join in again. Once a defender beats everything with their last card, the round is over at once.',
    ],
    moves: [done('vera'), done('boris'), done('anna')],
  },
  {
    id: 'draw', chapter: FIGHT, title: 'Drawing new cards',
    text: [
      'After every round, everyone with fewer than six cards draws back up to six. If you have six or more, you draw nothing.',
      'Whoever opened the attack draws first, then the player on their left, and so on around the table. The defender draws when their turn comes. That was Vera, you, Anna, and then Boris.',
    ],
  },
  {
    id: 'limit', chapter: FIGHT, title: 'How many cards you can add',
    text: [
      'There can never be more unbeaten cards on the table than the defender has cards in their hand.',
      'This is later in another game. Anna has two cards left, and you attack her with two eights. That is all she can answer, so your third eight has to wait. There is no other limit.',
    ],
    start: () => position('you', 'Hearts12', 0, [
      ['Spades8', 'Clubs8', 'Diamonds8', 'Diamonds13'], ['Clubs10', 'Hearts11'], ['Spades6', 'Clubs9', 'Diamonds12'], ['Diamonds5', 'Spades7', 'Clubs11', 'Hearts4'],
    ]),
    moves: [attack('you', 'Clubs8'), attack('you', 'Diamonds8')],
  },
  {
    id: 'take', chapter: TAKING, title: 'Giving up',
    text: [
      'Back in the first game, you attack Anna with the {Clubs6} and add the {Diamonds6} without waiting for her answer. She beats the {Clubs6} with the {Clubs8}, but has nothing that beats the {Diamonds6}.',
      "A defender who can't beat every card, or doesn't want to, says that they are taking the cards. That doesn't end the round just yet.",
    ],
    start: () => after('draw'),
    moves: [attack('you', 'Clubs6'), attack('you', 'Diamonds6'), defend('anna', 'Clubs8', 'Clubs6'), take('anna')],
  },
  {
    id: 'countdown', chapter: TAKING, title: 'Three seconds to add more',
    text: [
      'Count down from three, out loud. Until then anyone can still add cards, under the usual limit. There is an eight on the table now, so you add the {Diamonds8}.',
      'A new card stops the count, even at the last moment, and Anna chooses again: defend after all, or take, which starts a new count.',
      "If nobody adds a card, she can't change her mind. Stop early if everyone is done, or if she can't be given any more cards.",
    ],
    moves: [attack('you', 'Diamonds8')],
  },
  {
    id: 'taken', chapter: TAKING, title: 'Picking up the cards',
    text: [
      'Anna takes again, and this time nobody adds anything. Every card on the table goes into her hand, beaten or not, along with the one she defended with.',
      'She also misses her turn to attack. The player on her left goes next, so Boris attacks Vera. Before that, everyone draws as usual.',
    ],
    moves: [take('anna'), timeUp],
  },
  {
    id: 'swap', chapter: TAKING, title: 'Swapping the 2 of trumps',
    text: [
      'If you hold the 2 of trumps, you can swap it for the face-up card under the deck. You give the {Hearts2} and get the {Hearts12}.',
      "You can do this at any moment, even when it isn't your turn, or while you are defending or taking. It stops being possible once the face-up card has been drawn. The trump suit stays the same, and now the 2 is drawn last.",
    ],
    moves: [swap('you', 'Hearts2')],
  },
  {
    id: 'bounce', chapter: BOUNCING, title: 'Passing the attack on',
    text: [
      'Vera attacks you with the {Spades9}. You can beat it, take it or bounce it.',
      "To bounce it, add a card of the same rank to the attack and push everything to the player on your left or right. You can only do this while you haven't beaten any card this round.",
    ],
    start: () => position('vera', 'Hearts2', 14, [
      ['Clubs3', 'Diamonds9', 'Clubs10', 'Spades11', 'Diamonds12', 'Hearts6'],
      ['Clubs5', 'Diamonds7', 'Clubs9', 'Diamonds10', 'Clubs12', 'Hearts4'],
      ['Spades3', 'Clubs7', 'Clubs11', 'Spades12', 'Diamonds13', 'Hearts5'],
      ['Diamonds4', 'Spades7', 'Spades9', 'Diamonds11', 'Clubs13', 'Hearts3'],
    ], ['Spades6', 'Diamonds8', 'Spades4', 'Diamonds5', 'Clubs6', 'Spades10']),
    moves: [attack('vera', 'Spades9')],
  },
  {
    id: 'bounced', chapter: BOUNCING, title: 'A new defender',
    text: [
      'You add the {Diamonds9} and bounce the attack to Anna. Now she is the defender, and you can add cards against her like the others.',
      'The new defender can bounce it too, in either direction, even back to you. Anna adds the {Clubs9} and sends it to Boris, who now faces three cards.',
      "Bouncing doesn't change who draws first. That is still Vera, who opened the attack.",
    ],
    moves: [bounce('you', 'Diamonds9', 'anna'), bounce('anna', 'Clubs9', 'boris')],
  },
  {
    id: 'enough', chapter: BOUNCING, title: 'Who you can bounce to',
    text: [
      'They need at least as many cards as there will be attacks, counting the one you add.',
      "Vera attacks with the {Diamonds11}. Your {Spades11} would make it two attacks, and Vera has only one card left, so you can't send it back to her. Anna has three, so it goes to her.",
      'Anyone without cards is passed over. Your neighbour is the next player who has some.',
    ],
    start: () => position('vera', 'Hearts2', 0, [
      ['Clubs6', 'Spades11', 'Diamonds12'], ['Spades5', 'Clubs9', 'Hearts8'], ['Diamonds4', 'Clubs10', 'Spades13', 'Hearts3'], ['Diamonds11', 'Clubs14'],
    ]),
    moves: [attack('vera', 'Diamonds11'), bounce('you', 'Spades11', 'anna')],
  },
  {
    id: 'right', chapter: BOUNCING, title: 'Bouncing to the right',
    text: [
      'Play goes to the left, so bouncing to the right sends the attack backwards. Vera attacks you with the {Clubs5}. You add the {Diamonds5} and send it straight back to her.',
      'She beats both cards, which would normally earn her the next attack. But beating an attack that was bounced to the right earns nothing, because the turn has already gone past her. It goes on to the player on her left, and that is you.',
    ],
    start: () => position('vera', 'Hearts2', 14, [
      ['Spades4', 'Diamonds5', 'Clubs8', 'Spades10', 'Diamonds13', 'Hearts9'],
      ['Diamonds3', 'Spades6', 'Clubs9', 'Diamonds10', 'Spades12', 'Hearts4'],
      ['Clubs3', 'Diamonds6', 'Spades8', 'Clubs11', 'Diamonds12', 'Hearts7'],
      ['Clubs5', 'Spades7', 'Clubs10', 'Diamonds11', 'Clubs13', 'Hearts3'],
    ], ['Spades9', 'Clubs7', 'Clubs12', 'Diamonds8']),
    moves: [
      attack('vera', 'Clubs5'), bounce('you', 'Diamonds5', 'vera'),
      defend('vera', 'Clubs10', 'Clubs5'), defend('vera', 'Diamonds11', 'Diamonds5'),
    ],
  },
  {
    id: 'skipped', chapter: BOUNCING, title: 'A bounce costs a turn',
    text: [
      'A bounce counts as an attack, so you are skipped if you would attack right after a round in which you bounced. The next attack goes to Anna, on your left. You can still add cards to it.',
      'You only ever miss the very next attack, even if you bounced several times or had to take the cards as well. If someone else was due to attack then anyway, you lose nothing.',
    ],
    moves: [done('you'), done('anna'), done('boris')],
  },
  {
    id: 'pair', chapter: BOUNCING, title: 'With two players',
    text: [
      'When only two players hold cards, there is no left or right. A bounce goes to the other player, and beating it earns the next attack as usual.',
      'Anna attacks with the {Diamonds10} and you bounce it with the {Clubs10}. She beats both, so she attacks again. If she took them instead, you would attack next, even though you bounced: having to take the cards is the greater penalty.',
    ],
    start: () => position('anna', 'Hearts2', 0, [
      ['Diamonds3', 'Spades8', 'Clubs10'], ['Spades4', 'Diamonds10', 'Diamonds12', 'Clubs13'], [], [],
    ]),
    moves: [
      attack('anna', 'Diamonds10'), bounce('you', 'Clubs10', 'anna'),
      defend('anna', 'Diamonds12', 'Diamonds10'), defend('anna', 'Clubs13', 'Clubs10'), done('you'),
    ],
  },
  {
    id: 'out', chapter: ENDING, title: 'Getting out',
    text: [
      'Once the deck is gone, trump card included, nobody draws any more. The last in line may get fewer cards, or none.',
      'From then on, playing your last card puts you out of the game, and safe, even in the middle of a round. Boris is out already. You attack with both kings and are out too, so turns pass over you.',
      'While there is still a deck, an empty hand only means you draw again after the round.',
    ],
    start: () => position('you', 'Hearts2', 0, [
      ['Spades13', 'Diamonds13'], ['Clubs10', 'Spades14', 'Hearts4'], [], ['Diamonds7', 'Clubs9'],
    ]),
    moves: [attack('you', 'Spades13'), attack('you', 'Diamonds13')],
  },
  {
    id: 'durak', chapter: ENDING, title: 'The durak',
    text: [
      'The others play on until only one of them has cards. Anna beats your kings, then attacks Vera with her last card. Vera cannot beat it and has to take it, so she is the durak.',
      'If she had beaten it, it would have been a draw and nobody would be the fool. Beating the final attack saves you, even if you still have cards left.',
      'Durak has many versions. At your own table, agree on the rules before you deal.',
    ],
    moves: [
      defend('anna', 'Spades14', 'Spades13'), defend('anna', 'Hearts4', 'Diamonds13'), done('vera'),
      attack('anna', 'Clubs10'), take('vera'),
    ],
  },
  {
    id: 'round', chapter: REAL, title: 'One round, start to finish',
    text: [],
    steps: [
      'Attack the player on your left with one card.',
      "They beat it with a higher card of its suit or a trump, or take it. If they haven't beaten anything yet, they can also bounce it with the same rank.",
      'Everyone else can add ranks that are on the table, up to as many cards as the defender holds.',
      'If every card is beaten, discard them all. The defender attacks next, unless it was bounced to the right.',
      'If the defender takes, they miss a turn and the player on their left attacks.',
      'If the next to attack bounced this round, skip them, unless only two are playing.',
      'Draw up to six: whoever opened the attack first, then to the left.',
      'Once the deck is gone, playing your last card puts you out. The last one holding cards is the durak, unless they have just beaten the final attack.',
    ],
  },
]

/** Where the page called `id` leaves the game. */
const after = (id: string): Game => positions(PAGES.findIndex((p) => p.id === id)).at(-1)!

/** Every position a page goes through: the one it starts from, and one after each of its moves. */
export function positions(page: number): Game[] {
  const { start, moves = [] } = PAGES[page]!
  const out = [start ? start() : positions(page - 1).at(-1)!]
  for (const { run } of moves) out.push(run(out.at(-1)!))
  return out
}

/** The card you play next, if the page after this one begins with that. */
export function yourCard(page: number): Card | null {
  const next = PAGES[page + 1]
  const first = next && !next.start ? next.moves?.[0] : undefined
  return first?.by === 'you' ? (first.card ?? null) : null
}

/** Splits a paragraph into words and cards. */
export const pieces = (text: string): (string | { card: Card })[] =>
  text.split(/\{(\w+)\}/).map((part, i) => (i % 2 ? { card: part as Card } : part))
