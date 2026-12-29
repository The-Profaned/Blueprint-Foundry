# The railroad kit

`src/railkit` makes turns, hills, turns on a hill, splits, mergers and junctions from one blueprint with a straight piece of railway. Unreal asks for
them with the calls in `unreal/helper/railkit.ts`.

| File | What it does |
| --- | --- |
| `straight.ts` | Reads the straight: where each part is, along the tracks, to their right and above them |
| `way.ts` | The way that a piece goes: stretches that turn or change their climb evenly |
| `lay.ts` | Puts the parts of the straight along ways |
| `build.ts` | Makes a blueprint of that, with tracks and power lines joined, and switches |
| `whole.ts` | The ways of a T junction and of a crossing |
| `kit.ts` | Which pieces there are, and what to make instead when one doesn't fit |

## Taking one track to a station

Open a straight with two side-by-side tracks in the Unreal designer, press **K** and search for **single**. The Splits and Mergers lists each have two extra choices.

| Piece | What it connects |
| --- | --- |
| Single exit right 45 or 90 | A train on the right rail can go straight or take one track out to the right. |
| Single merge right 45 or 90 | A train coming back from the right joins the right rail in the original direction. |

Both main tracks run through all four pieces. Each has one switch and five open rail ends. Face along the main line in the direction of travel when placing either piece. Use the aim hint shown for that piece. The distance depends on the width and shape of the straight. Where the kit uses half foundations, the one on the branch sits under the single track.

The 45° and 90° options stay in the list even when you change the ordinary turn angles. The kit tries a shorter approach or tighter curve when space is limited. If it still cannot fit the requested angle, try a larger designer. The single arm uses the corresponding side of the straight's structure. As with junctions, check any omitted equipment and add signals for your routes.

## Making a matching single-track kit

With the same dual straight open, press **K** and choose **Single track**. A straight named `R3-DBL Straight` suggests `R3-SGL` for the new kit. Other names without the `-DBL` suffix get “ Single” appended. Change the name before saving if needed.

The designer takes the right rail and the parts on its side, keeps shared parts centered between the two tracks, and moves that assembly so the remaining rail runs down the middle. It rebuilds end pads where needed. Check the preview for wide shared structures and equipment mounted on the discarded side.

- Use **Straight long** for the matching full-length piece, even when the original has a floor. **Straight short** is the short extension.
- Use **Bend left 45** after **Single exit right 45** to run parallel to the main line. At the standard radius the new track is 14 m outside the right rail. **Bend right 45** after the same exit completes a right angle.
- For a parallel return, place **Bend left 45** before **Single merge right 45**. Keep the dual pieces facing the original direction of travel.

Turns, hills, splits, mergers and junctions are available for the single line too. Switch back to **Dual track** for the station exits and merges. Each mode remembers its name and ticked pieces while you work on this straight. Both use the same designer size, slope and angle settings. The source blueprint stays unchanged.

## How the parts follow the tracks

- **Foundations on an even hill of 2 m each** are the game's 2 m ramps, in the same material and paint, and railings are its sloped ones. The end of a hill
  start is a ramp too, so that the next piece can snap to it. Floors lean only where no ramp fits: where a hill starts and ends.
  What has no foundations, such as the sample "Double rail", gets no floor.
- **Half a foundation under every open end**, 4 m long and 8 m wide, where there is no floor from end to end or something reaches lower than it. In the
  game a blueprint only turns with a foundation, so without one the next piece can't be put in line with a turn. It is level also on a hill, square to the
  tracks, and at the same place under them on every end of the same slope. On a slope it is some whole metres lower, because there the parts over it reach
  lower and hang out over its outer side. The straight itself has it as "Straight long".
  Players can take them away by hand after building, so each is a part of its own that nothing hangs on.
- **Each piece lands without a nudge along the tracks.** The game puts the side of the box around a blueprint against the foundation that is pointed at.
  The middle of that box is halfway between the parts that reach farthest, and that and half its length are whole metres (`boxAround` in
  unreal/helper/stamp.ts, `boxAlong` in lay.ts). So a piece whose half length ends between 0.26 and 0.5 m past a whole metre would land 1 m short,
  as tried in the game. On such a piece, the block of the edge at its far end is there twice, and the
  second one goes up to 0.75 m on into the same block of the next piece, where it can't be told apart (`reachingOn` in kit.ts).
  Where a piece goes down, its parts lean out behind its start, farther the lower they are under the tracks. As much farther
  back is then the half foundation at the end before it. No box is larger than the designer, but for the junctions.
- **Sideways, the game holds a piece by the middle of its box too.** That is up to 3 m beside the tracks for the turns, so its description says how far
  beside the middle of the half foundation to point. For the turn of 90° it is 5 m, more than there is to point at, so that one is nudged.
- **The half foundation at the start of each piece lies on the designer's floor**, because the game holds a blueprint by that. So a piece that goes down
  lies partly under the floor. Our own rules call that outside of the designer. See "What rests on a guess".
- **Foundations and walkways** turn little by little. Around a bend there are more of them, a little into each other, so
  no gap is wider than 5 cm. Where they overlap, one is 1 cm lower, so that nothing flickers. The first and the last stand square to the ends, at their full height.
  Two columns of tiles beside each other leave slits in a bend, because their edges are straight. The outer column is moved over the other one by that much,
  where its own outer edge lies under something.
  Where a hill starts or ends, the first tile is level and so gets up to 25 cm off the curve. The others take on that much too, so the floor has no steps.
  Where there are half foundations to snap to, a floor that bends or turns on a hill is made of tiles of 4 m, also in place of ramps, and in a turn each
  tile is as steep as its own side of the way. That leaves steps of 3 cm at most. The underside of a
  floor keeps its ramps, with their level blocks.
  A floor far under the tracks has as many tiles as its own way needs. Signs that lie on a floor lie on its tiles.
- **What stands together**, such as a rib made of pillars and beams, keeps its shape, leans together, and comes whole or not at all. A piece shorter than the straight takes
  the middle of its pattern, and starts and ends between two such groups.
- **Walls, railings and fences** follow the curve the same way.
- **Beams along the tracks** become several straight ones. The first and last 4 m are square to the ends and those between cut the corners, up to 16 cm off
  the curve. Small pillars that lie down as sleepers go along the same line. This is how turns of 5° and 10° were built by hand in the game.
- **Tracks, belts, pipes and hypertubes** are drawn as new curves. Tracks that turn 90° are made of two.
- **At the top of a hill**, the level foundation at the end reaches up to 31 cm over the line of the tracks. The next
  piece needs it there. It doesn't hide the rails: the model of the track is 135 cm high, with the rails on top.
- **Pillars, poles, signals, lights and machines** stay upright. The rest leans with a hill.
- **What the straight has at both of its ends**, such as a pole, comes once where one repeat goes on into the next. A piece has it only at its start.
- **Signals** move along to where the pieces of track on both sides are 12 m or longer.
- **Power lines** go on from pole to pole, and to each branch of a split.
- On a split, what would stand in the way of another branch is left out.

## The pieces

- The turns are 1, 2, 3, 4, 5, 10, 15 and 90°. As in pieces built by hand in the game, a short one is one turn over about 15 m, and a long one is the same turn
  twice. With foundations, a short one is at least 16 m long. For 5° and 10°, tracks and beams come within 5 cm of those.
- Every turn is there on the level, on the way up and down, and at the start and end of a hill.
- Hills climb 2 m for every foundation, 14.0° or 25%, as the game's ramps do. That is 1:4. The wiki's numbers for what can be built (2026-12-26) are 1:3.4 between level
  foundations, 1:2.7 between 2 m ramps and 1:2.25 with beams. Tracks can be built up to 25°, but trains can't climb that: steeper pieces were
  impossible for trains in the game (2026-12-26), and players on the wiki (fandom.com, Electric Locomotive) name chains of 2 m ramps as the steepest. The game's
  own number isn't known. A gentler slope can be asked for, a steeper one can't.
- A turn on a hill has a steeper inner track, because that climbs as high over a shorter way: 14.3° with turns up to 5°, 14.5° with 10° and 14.8° with 15°.
- No track bends tighter than 17 m, the smallest radius that satisfactory.wiki.gg gives. The game's own limit for building is 15 m.
- The ends of hills are whole half metres away from the start, because the game nudges by those. Turns end anywhere, but on a hill also at half metres of height.
- A split has one track in, and two out. A merger is a split of the straight's other end, turned right round. "Merge left" has a track that comes in
  from the left.
- The T junction and the four-way crossing are one blueprint each (`whole.ts`). They have 12 m of track before the switches and the curves after them, on every
  side, so they are 64 m across with one track and 72 m with two that are 8 m or 12 m apart. That is larger than any designer. The game can place such blueprints, but no
  designer can open them. Their file says how large a designer would have to be, and they are the same in every kit, whichever designer that is for.
- The crossing goes against a line by any of its sides, and lands without a nudge. So does the T by its foot. By the other two sides, the game holds it by the
  middle of its box, which is beside the line, so it is best to start with the T or to put its foot at the end of a line. Its description says so. Where the box would end
  1 m past the foot, what reaches farthest at the back of the T is there twice, the second one a little farther out (`reachingOut` in kit.ts).
- Where ways part, only the outside of each keeps its edge and its ribs. The floors fill all of it (`outside` in lay.ts). Without a floor, the tracks lie on beams across.
- Belts, pipes and machines are left out of a junction. Poles stay on the outside, and all of them have the same power.
- With two tracks, a junction has signals before the switches on every side: a path signal on the right, where trains come in, and a block signal on
  the left, where they are out again. The signals of the straight itself are left out.
- With two tracks, one for each direction, every way through a junction stays on the track for its own direction, whichever side the trains drive on.
- What stands at both ends of the straight blocks the next piece, as the game takes no second part in the same place. The kit has a note about that.
- When a piece doesn't fit in the designer, the kit has the nearest that does, and says so.

## What rests on a guess

Tried in the game on 2025-12-25 (1.2.6):

- A hill of ramps joins: straight, start, up, end, straight. The blueprint mode only takes the first straight and the hill start. After that it is the
  default mode and nudging, which is normal in the game.
- The crossing joins, with one track and with the two of "Double rail", and so does the T junction with those two. They were made of a middle and arms then.
- "Double rail Turn left 5 short" and "Hill up start left 5" join a straight. The next piece after a turn never lined up,
  because there was no foundation at the end. With the half foundations, it takes the direction and the place of the turn, but landed too high.

What is left:

1. **How high the game puts a blueprint in hand.** In saved worlds, all blueprints are held by the middle of the designer's floor. Pieces with
   their half foundations 8 m up came too high in a turn on a turn. Since then these lie on that floor in every design, and "Turn left 5 short" on
   itself needs no nudge (tried in the game on 2025-12-25). So the game puts the designer's floor level with the underside
   of the foundation that is pointed at, and the start of a piece lies on that floor. Where it goes down, the rest is under
   the floor: "Hill down start" and "Hill down" need no nudge either (tried in the game on 2026-12-26).
   That also shows that the box around a piece reaches out behind its start where it leans.
   Junctions in one blueprint, 80 m across, were placed and joined in the game on 2026-12-26. They were made the same way,
   but from another straight.
2. **Placing a piece against one that leans or is turned.** The first and last foundation stand exactly as the next piece needs them. That a blueprint
   in hand turns with a foundation that is turned by 5° is how our own building works. What the game does at a foundation that leans isn't known.
3. **Foundations in one another.** The rules allow that inside of a blueprint, as in game-saved ones.
