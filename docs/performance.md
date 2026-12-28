# Performance

`npm run bench:fronts -- <folder of an older build>` measures everything a player waits for, in that build and in this one, and grades the result with the rubric below. The rubric was committed before the work it grades, and hasn't changed since.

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
