# Performance

`npm run bench:fronts -- <folder of an older build>` measures everything a player waits for, in that build and in this one, and grades the result with the rubric below. The rubric was committed before the work it grades, and hasn't changed since. Only the results at the end were added.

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

## Results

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
