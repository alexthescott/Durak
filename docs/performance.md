# Performance

`npm run bench:fronts -- <folder of an older build>` measures everything a player waits for, in that build and in this one, and grades the result with the rubric below. The rubric was committed before the work it grades. It has been changed once, before the second round of work, and only to ask for more: see [Second round](#second-round).

## Rubric

There are 16 fronts, and each counts the same.

| Group | Front | What is measured |
| --- | --- | --- |
| Opening | Form | From opening the address until the front page can be used |
| | Form on a slow phone | The same with a processor 4 times slower, 1.6 Mbit/s and 150 ms to the server |
| | Table behind the form | From opening the address until the table is drawn and nothing is going on any more |
| | Longest freeze | The longest the page doesn't respond while it opens |
| | Hosting | From **Host a game** until the lobby is on the screen |
| Tables | Painting | Time that building all five tables takes away from the page |
| | Picking a table that isn't ready | How long the page freezes, on average |
| | Getting all tables ready | From the first until the last |
| Drawing | Looking around | One whole frame |
| | Pointing at a card | All frames until the card is up |
| | Playing a card | All frames until it lies on the table |
| | Dealing | All frames until four players have their cards |
| | The fool's cap | All frames until it lies still |
| Moves | The Expert | Time to think of the same moves |
| | The page | Script that runs when the game goes from one state to the next |
| | Data | Bytes that the host sends out for a game |

**Score of a front**: speed-up ÷ 5, or floor ÷ time now, whichever is higher, and never more than 100%. The floor is a measured cost that no program with the same result can avoid. So a front gets full marks for being 5 times faster, or for having nothing left to gain.

**Grade**: the average of all fronts. It has to be at least 95%.

**Conditions**, without which there is no grade at all:

- The pictures of the tables are the same as before.
- Partial redraws are the same as whole ones (`bench:check`).
- The Expert makes the same moves as before.
- Every test passes.

Times are from a computer without a graphics card, so they only mean something next to each other.

## Second round

Committed before the work it grades, like the first one. The fronts, the score of each and the conditions stay the same, and so does the build that everything is measured against (`b95ea3d`). What changes:

- **Two screens.** Every front is measured in a desktop browser (1280 × 720, with a mouse) and in a phone-sized one (390 × 844, upright, touch, 3 pixels to a point). They draw differently: a phone has no glow and draws straight to the canvas. Each screen gets a grade of its own, and **both have to be at least 95%**.
- **No floor for "Table behind the form".** It was the cost of compiling the shaders for that one picture. A picture made beforehand doesn't need any, so that isn't a cost that no program can avoid. Only being faster counts now.
- **A picture counts as drawn once it is on the screen**, whether it is drawn on the canvas or loaded from a file.
- **Front page.** If it is a picture made beforehand, it has to look like the one that would have been drawn: the same cards, cap, light and cloth, no further than 4 CSS pixels from where they would have been.

## Results of the second round

From 30 December 2026, against the same old build (`b95ea3d`). On a desktop, the build from before this round got 78% by the stricter rules.

**Grades: 81% on a desktop and 79% on a phone.** Both are short of 95%, and [what is left](#why-95-is-out-of-reach) can't make up for it. All conditions are met: not one of 33.6 million colour values in the pictures of the tables differs from the build before this round.

### Desktop

| Front | Before | After | Faster | Floor | Score | At best |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Form | 2,137 ms | 36 ms | 59.4× |  | 100% |  |
| Form on a slow phone | 4,922 ms | 434 ms | 11.3× |  | 100% |  |
| Table behind the form | 2,140 ms | 48 ms | 44.6× |  | 100% |  |
| Longest freeze | 1,754 ms | 50 ms | 35.1× |  | 100% |  |
| Hosting | 1,306 ms | 61 ms | 21.4× |  | 100% |  |
| Painting | 1,425 ms | 249 ms | 5.7× |  | 100% |  |
| Picking a table that isn't ready | 1,212 ms | 44 ms | 27.5× |  | 100% |  |
| Getting all tables ready | 26,820 ms | 4,687 ms | 5.7× |  | 100% |  |
| Looking around | 319 ms | 271 ms | 1.2× | 211 ms | 78% | 100% |
| Pointing at a card | 92 ms | 76 ms | 1.2× | 21 ms | 28% | 62% |
| Playing a card | 1,201 ms | 891 ms | 1.3× | 393 ms | 44% | 68% |
| Dealing | 9,240 ms | 4,750 ms | 1.9× | 1,316 ms | 39% | 86% |
| The fool's cap | 50,328 ms | 3,888 ms | 12.9× |  | 100% |  |
| The Expert | 23.23 ms | 0.95 ms | 24.5× |  | 100% |  |
| The page | 3.1 ms | 3.47 ms | 0.9× |  | 18% | 42% |
| Data | 2,765 bytes | 580 bytes | 4.8× |  | 95% |  |

### Phone

| Front | Before | After | Faster | Floor | Score | At best |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Form | 2,093 ms | 36 ms | 58.1× |  | 100% |  |
| Form on a slow phone | 4,803 ms | 447 ms | 10.7× |  | 100% |  |
| Table behind the form | 2,099 ms | 124 ms | 16.9× |  | 100% |  |
| Longest freeze | 1,701 ms | 60 ms | 28.4× |  | 100% |  |
| Hosting | 1,189 ms | 43 ms | 27.7× |  | 100% |  |
| Painting | 1,405 ms | 258 ms | 5.4× |  | 100% |  |
| Picking a table that isn't ready | 681 ms | 136 ms | 5.0× |  | 100% |  |
| Getting all tables ready | 7,819 ms | 2,747 ms | 2.8× |  | 57% |  |
| Looking around | 340 ms | 254 ms | 1.3× | 185 ms | 73% | 100% |
| Pointing at a card | 317 ms | 150 ms | 2.1× | 22 ms | 42% | 100% |
| Playing a card | 1,701 ms | 1,194 ms | 1.4× | 418 ms | 35% | 73% |
| Dealing | 13,405 ms | 6,940 ms | 1.9× | 1,340 ms | 39% | 100% |
| The fool's cap | 42,226 ms | 2,058 ms | 20.5× |  | 100% |  |
| The Expert | 23.23 ms | 0.95 ms | 24.5× |  | 100% |  |
| The page | 3.11 ms | 3.33 ms | 0.9× |  | 19% | 41% |
| Data | 2,882 bytes | 514 bytes | 5.6× |  | 100% |  |

### Why 95% is out of reach

At 95%, all fronts together may lose 0.8 of a front. "At best" is what a front would get if there was nothing left to improve, and it is measured, not guessed:

- **The page**: the same game, with the host's table never drawn at all. The rest is the rules, the computer players, encryption, and the buttons and names around the table. That alone takes 1.46 ms, and 5 times faster would be 0.62 ms.
- **Looking around, pointing, playing, dealing**: every pixel that ends up different is drawn exactly once, and for nothing but the price of looking up the textures, shadows and reflections on it. No light is worked out, and nothing is ever drawn that something else covers. To that comes what each frame costs with nothing in it: clearing, smoothing edges, and showing what changed.

With all of that, the grade would be **91.2% on a desktop and 94.7% on a phone**, with full marks for every other front. The page alone loses 0.6 of the 0.8. On a phone the limit is so close to 95% that measuring again could put it on the other side, but getting there would take a renderer without any waste at all, and shaders for the other tables that compile 1.8 times faster.

What would get past this changes what players see: fewer pixels or frames while cards move, or simpler light. It is also a limit without a graphics card. With one, drawing is far cheaper. This hasn't been measured on one.

`npm run bench:fronts` prints these limits next to the grade. "With free light" is a stricter one: today's frames, with only the light left out.

### What was tried and left out

- **Remembering the table with and without lamplight**, so that only shadows have to be looked up where a card moves. Dealing took 4% less time on a desktop and 19% less on a phone. But at the edges of the table and its rim, hundreds of pixels came out wrong, by up to 49 out of 255. With only the flat part of the table remembered they were right, but then a phone gained 11% on dealing, less than half a point of the grade, for two more pictures the size of the screen in memory.
- **Drawing bare table straight to the canvas**, without the buffer that smooths edges. A third of the price, but only a small part of what changes is bare table, so in the end it took as long as before.
- **Leaving out shadows behind the cards in your hand**: no difference.

### What it cost

- The pictures of the front page add 3.7 MB to the site. Each visitor loads one, of 42 to 746 kB.
- Someone on a desktop who hosts a game after a few seconds waits about 0.35 s longer for the first table (on a phone less than 0.1 s), because nothing has been drawn before that any more. The lobby itself is there as soon as before.
- After a change to the cards, the cap, the cloth or the light, `npm run front` has to take the pictures again.

## Results of the first round

From 28 December 2026, against the build before this work (`b95ea3d`). The older build was measured about an hour before the newer one, on the same computer. Runs differ by up to a fifth, and the one before this came to 80.5%.

| Front | Before | After | Faster | Floor | Score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Form | 2,481 ms | 61 ms | 40.7× |  | 100% |
| Form on a slow phone | 5,594 ms | 467 ms | 12.0× |  | 100% |
| Table behind the form | 2,484 ms | 1,691 ms | 1.5× | 1,354 ms | 80% |
| Longest freeze | 1,956 ms | 135 ms | 14.5× |  | 100% |
| Hosting | 1,139 ms | 64 ms | 17.8× |  | 100% |
| Painting | 1,643 ms | 421 ms | 3.9× |  | 78% |
| Picking a table that isn't ready | 1,464 ms | 62 ms | 23.6× |  | 100% |
| Getting all tables ready | 28,914 ms | 6,205 ms | 4.7× |  | 93% |
| Looking around | 348 ms | 306 ms | 1.1× | 262 ms | 86% |
| Pointing at a card | 115 ms | 87 ms | 1.3× | 26 ms | 30% |
| Playing a card | 1,443 ms | 1,109 ms | 1.3× | 486 ms | 44% |
| Dealing | 10,601 ms | 6,625 ms | 1.6× | 1,641 ms | 32% |
| The fool's cap | 56,236 ms | 4,926 ms | 11.4× |  | 100% |
| The Expert | 29.6 ms | 1.22 ms | 24.3× |  | 100% |
| The page | 4.31 ms | 4.58 ms | 0.9× |  | 19% |
| Data | 2,863 bytes | 494 bytes | 5.8× |  | 100% |

**Grade: 79%**, which is short of 95%. All conditions are met: 3 of 18 million colour values in the pictures of the tables differ, by 1 out of 255.

What keeps the rest from full marks:

- **Looking around, pointing, playing, dealing**: nearly all of it is shading pixels that really change. For the first three, the floor rules out 5 times.
- **Table behind the form**: most of it is compiling the shaders for that one picture.
- **The page**: a few milliseconds, spread over drawing calls and rebuilding the buttons.

The floors are for the same shaders, resolution and number of frames. The one for a whole frame is what it costs to look up the textures, shadows and reflections on every pixel without working out any light. The ones for moving things are that price for each pixel that ends up different.
