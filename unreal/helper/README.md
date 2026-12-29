# The helper's calls

The helper keeps the open blueprint. Unreal asks, and draws what comes back. The TypeScript types are
in `session.ts` (`Request`, `Reply`), `host.ts` and the file named at each group below.

## The basics

- **One line of JSON each way.** `{"do":"open","path":"..."}` goes in, `{"is":"opened",...}` comes out,
  in the same order as the requests.
- **`failed`** can answer any request: `{"is":"failed","message":"...","to":"...","path":"..."}`. The message is for the player. `to` is the request, and `path` the one it had.
  Nothing has changed then.
- **Never skip a reply.** Every `changed` builds on the one before, and each shape is sent only once.
- **While the player points**, send the next question only after the last answer, with the newest
  pointer position. Otherwise the hologram trails behind a queue of old questions.
- **A `?` after a field** means that it can be missing. Unreal should then read it as not given, not as false or 0.

Units are the game's own: cm, Z up, X forward. Degrees and percent where it says so.

| Written here as | JSON |
| --- | --- |
| transform | 10 numbers: position x y z, rotation x y z w, scale x y z. The order of `FVector`, `FQuat`, `FVector` |
| point, size | 3 numbers: x y z |
| type | Class path, `/Game/.../Build_X.Build_X_C`. It is also the key in the models folder's `parts.json` |
| id | Name of one placed part. It stays the same until the part is replaced by another kind |
| state | `valid`, `warning` (allowed, but it clips or the rule isn't certain) or `blocked` |

### Parts and shapes

A part in `added`:

```json
{
  "id": "Persistent_Level:PersistentLevel.Build_SmelterMk1_C_2146819737",
  "type": "/Game/FactoryGame/Buildable/Factory/SmelterMk1/Build_SmelterMk1.Build_SmelterMk1_C",
  "shape": "/Game/FactoryGame/Buildable/Factory/SmelterMk1/Build_SmelterMk1.Build_SmelterMk1_C|0",
  "at": [200, 100, 0, 0, 0, 0, 1, 1, 1, 1],
  "pieces": [{ "model": "models/Build_SmelterMk1.glb", "at": [0, 0, 0, 0, 0, 0, 1, 1, 1, 1] }],
  "swatch": "/Game/FactoryGame/Buildable/-Shared/Customization/Swatches/SwatchDesc_Slot0.SwatchDesc_Slot0_C"
}
```

- `shape` names a list of triangles in `shapes`, of this reply or an earlier one since `opened`. It is
  what the pointer hits, and what is drawn when there are no pieces.
- `shapes` maps names to corners, x y z after each other, in the part's own space. They run
  counter-clockwise seen from outside; Unreal wants them clockwise. A name that is sent again
  replaces the old triangles.
- `swatch`? is the paint or metal finish, one of the `swatches` in `about`. The file doesn't hold the
  colors of a swatch: they belong to the world that the blueprint is built in.
- `finish`? goes on top of the swatch's colors, such as shiny. A metal finish is here and in `swatch`.
- `pieces`? are the models that make up the part, in its own space. `model` is a file in the models folder.
  It stands `at` a transform, or has a `bend` of 15 numbers for a spline mesh along X: start, its tangent,
  end, its tangent and up. Missing when the models folder has none for the part. `places`? are all transforms
  where a pipe's flow indicator can stand, best first: Unreal takes the first with nothing in the way.
- `buttons`? are those in an elevator's cabin: `at` is a position and a rotation in the part's own space, `light` and
  `color` are red, green and blue, and `icon` is one of the game's, in `color`, or -1 for none. The cabin goes to a `stop`?,
  by its id, at a `height`? in cm in the elevator's own space and with a `name`?. Those are missing when the stop is.
- `state`? are up to three numbers that its materials show: the priorities of a merger's inputs, how far a valve is closed,
  how far a door is open in cm and whether it is locked, or the arrow of a railway switch, with 1 for straight on, 2 for left and 3 for right.
- `feet`? are those of a machine under which the ground isn't level with it: the number of each, and how many cm
  the ground is above the machine there, so below is negative. Unreal draws a leg down to it.
- `solid`? is true if the part's door is always closed, so that it stops the player too.

### `changed`

The answer to every edit.

| Field | What it is |
| --- | --- |
| `removed` | ids to take away. **Do this first**: a part that changed is in both lists |
| `added` | parts to add |
| `shapes` | new triangles |
| `room`? | the new size, when the designer changed |
| `isReplay`? | true for an undo or redo, which shows no parts being built or dismantled |
| `items`? | how many items the new parts cost together. It decides how long they take to rise |
| `selected`? | ids to select now. Missing means that the selection stays |
| `done`? | what was done, for the player. Empty when nothing was |
| `notes`? | `{severity, message, partIds}`: `blocked` parts were left as they were, `warning` is only to know |
| `canSkip`? | mirroring stopped at some parts, and could go ahead without them |
| `canUndo`, `canRedo`, `isChanged` | `isChanged` means there is something to save |

`opened` and `saved` have the last three too.

## Files and building (`session.ts`)

### `open`

Reads a blueprint, `path` being its `.sbp` file. Answers `opened`: `name`, `path` (empty for a new one), `room` (size) and the lists
of `changed`. Forget all parts and shapes from before. If it fails, the old blueprint is still open.

### `save`

`path`, `replace?`. Answers `saved`, or `exists` when there is a file already and `replace` isn't true.
A file that is replaced is kept as a backup. A blueprint without parts isn't saved, and one without changes is saved the same to the byte.
`exists` also comes with `replace`, once, when another program changed the file since it was saved here
or since the last `exists`. Ask the player again then.

The helper's own errors go to `%APPDATA%\Blueprint Designer\helper.log`, never to the output.

### `delete`

`path`, one of those in `worlds`. Deletes nothing yet. Answers `deleting` with its `path` and `files`, the two to move to the Recycle Bin,
which only Unreal can do. Fails for a file that isn't a blueprint in the game's folder. Send `deleted` next.

### `deleted`

`path` as `deleting` gave it, and `isInBin`: whether both of its files are in the Recycle Bin now. Answers `deleted` with a `message`. If the
blueprint is open, it stays open and has something to save again. When `isInBin` is false, a file that is gone is put back, and
the answer is `failed`.

### `recover`

Opens the unsaved work that was left behind when the program last ended, in a crash or because the window was
closed. Ask this once, at the start. Answers `opened` with a `message`, or `nothing`, which has a `message` when there
was work that couldn't be opened. `savePath` comes with `opened` when the player had saved the work to that file
before, so saving should go there again. The helper keeps this work by itself, within seconds of each change.

### `forget`

The player doesn't want the unsaved changes. Send this before the program closes or opens another blueprint, or
`recover` brings them back at the next start. If the blueprint stays open after all, its changes are kept again.
Answers `nothing`.

### `undo`

Goes back one edit. Answers `changed`, with empty lists when there is nothing to undo.

### `redo`

The same, forwards.

### `remove`

`ids`. Dismantles parts, and the power lines attached to them. Answers `changed`.

### `clear`

Dismantles every part, as one edit. The settings stay. Answers `changed` with a `message`, or fails when there are no parts. If they weren't
saved, a copy goes to `%APPDATA%\Blueprint Designer\backups` first. Without that copy, it fails. And as long as there are no new parts,
`recover` brings back the old ones.

### `aim`

Where a part goes when the player points somewhere. For parts that are placed whole.

| Field | What it is |
| --- | --- |
| `type` | what is in hand |
| `turns` | steps of the wheel. The part decides how many degrees a step is |
| `point` | where the pointer hits |
| `part`? | id of the part it hits. Missing means the floor |
| `fine`? | Ctrl is held |

Answers `aimed`: `type`, `name`, `ghosts` (parts as in `added`), `shapes` and `state`.

### `place`

Builds what the last `aim` showed. Answers `changed`. Fails if that was `blocked`, or if anything
changed since, so aim again after every edit.

## Building by hand (`hands.ts`)

### `hands`

One key press, or only a new place that the player points at. The helper keeps what is in hand, the
hotbars, the lock and the marks, so this one call does all of building, dismantling and painting.

| Field | What it is |
| --- | --- |
| `action`? | `{type, ...}`: `choose` (`item`), `openMenu` (`tab`), `cancel`, `putAway` (empties the hands), `primary`, `dismantle`, `sample` (`settings?`, `colors?`: false leaves them out), `rotate` (`steps`), `nextBuildMode` (`steps?`, 1 or -1), `quickSwitch` (`steps?`, 1 or -1: the next part or swatch in the same group), `toggleLock`, `nudge` (`forward`, `right`, `up` in cm), `release` (the click is let go: with One-Click Build the second click, otherwise don't send it), `toggleFilter`, `hotbarUse` (`slot`), `hotbarAssign` (`slot`, `item?`: otherwise what is in hand; with empty hands a material in the slot goes on the rest of the row), `hotbarMaterial` (`material`: puts the row's parts in it), `newSwatch` (`group`, `swatch`: what new parts of the group get), `hotbarCycle` (`steps`) |
| `aim` | `origin` and `direction` of the camera, `heading` in degrees, `point`? and `part`? that it hits, `fine`? and `multi`? for Ctrl, `normal`? of the surface at `point`, `apart`? for Automatic Clearance Separation, `freeTilt`? when Controlled X Axis Rotation is off, `facing`? (`spawn` or `always`) and `offset`? in degrees for Hologram Rotation Mode |
| `feet`? | holograms on screen, by the place `at` that they came with, and their `feet`, as Unreal found the ground under them. A machine that is built in exactly that place saves them |

An `item` is `{kind: "part", typePath}`, `{kind: "swatch", id}` or, only in the hotbar, `{kind: "blueprint", id}` with the path of its file. A dismantle `primary` is sent when the
hold is over, and one with `multi` marks the part. While painting, send `primary` for each new part.

Answers `hands`:

| Field | What it is |
| --- | --- |
| `change`? | a whole `changed` answer, if the action built or removed something. Take it before the rest |
| `mode` | `look`, `menu` (with `tab`), `build`, `dismantle` or `customize` |
| `newSwatches`? | in the menu of the customizer: the swatch that new parts of each group get |
| `type`?, `swatch`?, `name`? | what is in hand |
| `ghosts`, `shapes`, `state`, `issues` | the holograms, exactly what the next click builds, and why they aren't blue |
| `guides` | what the part in hand, or the loose end of a line, lines up with while `fine`: `kind` (`center`, or `input`, `output` or `any` for its own connection) and `line`, x y z of both ends |
| `replaces`? | the placed belt, lift or pipe that the next click changes. Hide it, as the ghost is in the same place |
| `clearance` | the boxes around the hologram and the buildings near it: `at`, the place of a cube of 1 m, and `blocks` for a red one |
| `marks` | the arrows, plates and power bolts at the connections of the hologram and of the buildings near it, and the rings where a pump's lift ends: `model` in the models folder, `color` (`input`, `output`, `neutral`, `power` or `lift`) and `at` |
| `paths` | where a small ring runs from the pump in hand to the ends of its lift: `line`, x y z of its points, and `from`, how far behind the pump the first one is, in cm |
| `targets` | connectors that a line can go to, x y z after each other |
| `buildModes`, `buildMode` | names, and which one is in use |
| `started`, `locked`, `hint`? | a line has its first end, or a pump is on its pipe and the wheel turns it around; H was pressed; what the next click does |
| `pole`? | with a power line in hand and a pole, wall outlet or power tower pointed at: where its connector is, how many lines are there and how many it takes, as `{at, used, most}` |
| `marked`, `along`, `onlyType`?, `skips`?, `alike`? | parts to dismantle (or placed blueprints, by names of their own, in the build mode for those), all parts that come down with them, power lines too, the filter (then the name of a blueprint), `true` if it leaves the part pointed at alone, and parts that have the swatch in hand already |
| `length`? | how long a line with its first end is now, in cm |
| `cost` | what the next click takes, or gives back when dismantling |
| `hotbar`, `slots` | the row in use, and its ten items or null. A saved blueprint has a `name`, `icon`? and `color`? too, and `hold` takes it in hand |
| `blueprint`? | the file of a placed blueprint, right after `sample` picked it in the build mode for whole ones. Take it in hand with `hold`. The mode is `look` by then |
| `message`? | for the player |

### `quick`

`material?`. What the wheel offers while E is held for 0.2 s; a shorter press sends `quickSwitch` instead.
It changes nothing: send `choose` for the entry that E is let go on. Answers `quick`:

| Field | What it is |
| --- | --- |
| `groups` | lists of `{type, name}`, with a divider between them in the game. Empty with nothing in hand. In `customize` a `type` is the `id` of a swatch or material |
| `material`? | the material shown. Missing for parts that don't come in materials |
| `previous`?, `next`? | what to send as `material` for the wheel beside this one. The left and right mouse button in the game. Missing when there is no other |

## Many parts at once (`design.ts`)

Unreal keeps the selection and sends it as `ids`? with each of these but `drop`. Leave it out for the
whole design. An empty list fails, except with `describe`. Power lines in it are ignored, because they
follow the parts they connect. The edits answer `changed` with `selected`, `done` and `notes`.

### `describe`

What the parts are, and could be. Answers `described`:

| Field | What it is |
| --- | --- |
| `kinds` | `{type, name, count}`, most first. Counts power lines too |
| `tiers` | `{family, name, count, mark, marks}`. `mark` is null when the parts differ |
| `recipes` | by kind of machine: `{machine, name, count, recipe, mixed, options}`. `recipe` is null when none is set, and when they differ, which `mixed` tells apart. An option is `{path, name}` |

### `carry`

Where the parts go when they are moved or copied to where the player points.

| Field | What it is |
| --- | --- |
| `copy` | leave the originals where they are |
| `held`? | id of the part that should snap, with the others following it. Another is used if it isn't fit for that |
| `turns` | steps of the wheel: 90 degrees for a group, and one part's own step |
| `point`, `part`?, `fine`? | as for `aim` |
| `nudge`? | cm to add after snapping, as x y z |
| `shown`? | the answer before this one is still on screen |

Answers `carried`: `held`, `state`, `problem` (why it is blocked, or empty), `shapes` and

- `ghosts`?: parts as in `added`, where they would be, with the power lines that follow. When moving,
  they have the ids of the originals. Missing when `shown` was true and nothing moved.
- `move`: the same as one transform, to apply after each part's own.

### `drop`

Moves or copies the parts to where the last `carry` showed them. Fails like `place` does.

### `move`

`by` (x y z in cm), `degrees`?. Turns the parts around their middle, then moves them. It doesn't snap
and doesn't refuse; `notes` has the problems.

### `tier`

`family` and `mark`, from `describe`. The parts get new ids, which `selected` has.

### `recipe`

`machine` (type) and `recipe` (class path), from `describe`. Sets it on every machine of that kind.

### `mirror`

`axis` (`x` or `y`), `copy`, `skipBlocked`?. A copy goes right beside the original. When some parts have
no mirror image nothing changes, and `canSkip` tells whether `skipBlocked` would do the rest.

### `spacing`

`axis` (`x`, `y` or `z`). Answers `spacing`: `axis` and `cm`, from one copy to the next, that suits
`repeat`. Can be slow for a big design, so don't ask while the player points.

### `repeat`

`step` (x y z in cm, from one copy to the next) and `count` (1 to 50). Stops at the first copy that
doesn't fit.

### `exact`

`id`. Where one part is, for fields to type in. Answers `exact`: `id`, `type`, `name`, `at` (x y z in cm,
the part's own origin), `heading` (degrees, -180 to 180) and `length`, which is null for parts other than
beams, or `{cm, min, max}`. Fails for a power line.

### `adjust`

`id`, `at`?, `heading`?, `length`? in the units of `exact`. Puts one part exactly there, as one edit and
without snapping. Send only what the player changed: the rest stays as it is, to the last digit. A length
outside `min` and `max` becomes the nearest one. Answers `changed` with `selected`, `done` and `notes`, the
problems that this brings. It isn't refused for them.

## Whether two blueprints link up (`linking.ts`)

### `link`

Tries a second blueprint right beside the open one, as if both were placed in a world with "Blueprint Snap & Auto
Connect". It goes through the same code as `stamp` and changes nothing.

| Field | What it is |
| --- | --- |
| `path`? | the second blueprint. Missing for the open one once more, as it is now |
| `side` | where it goes: `+x`, `-x`, `+y`, `-y`, `+z` or `-z` |
| `turns`? | quarter turns of the second one |

Answers `linked`: `ghosts`, `shapes` and `state` of the second one with the new lines, `done` (how many connections, for the
player), `targets` (the ends on that side that stay open, x y z after each other) and `lines`, a list of `{is, text, partIds}`: what joins, what is wrong, what stays open, and last one line for each kind of end that is only too far away. `is` is
`joined`, `open`, `warning` or `blocked`. `partIds` are parts of the open blueprint. Fails when one of the two is empty.

## The open area (`area.ts`)

A field of 1200 m without a designer around it, to see how finished blueprints go together. They are placed there with `hold`,
`stamp` and `build`, like anywhere else. It is never saved as a blueprint: `area.json`, beside the hotbars, has which file stands where, and
each time the area is opened, those files are read and placed again in that order. It also has which ends were joined, so the same lines come back. Parts built there by hand aren't kept.
`isChanged` is always false in it, and `save` fails.

`hold` offers one more of its `modes` there, before the game's own: `End to End (only here)`. The open end that is nearest to `point` goes on in what is
in hand, exactly, also where it leans or is turned by a few degrees. `turns` goes through the ends in hand that fit. One `build` places it. With no `part` and no end within 16 m, it goes on the ground and joins nothing. The game has no such mode.
Nothing goes under the ground, so a line of railway climbs before it goes down.

### `area`

Opens it. When it is open already, that takes in what changed in the files. Answers `opened` with `isArea`: true and a `message`.

### `links`

What links up in all of the area. Answers `linked`, as `link` does, with no `ghosts`, because they are all placed. `targets` has every open end.

## A saved blueprint inside the open one (`stamp.ts`)

### `hold`

`path`. Takes a saved blueprint in hand. Answers `held`: `path`, `name`, `icon`?, `color`, `parts` (how many), `cost`, `modes` and `arrow`. `modes`
are the build modes that R steps through, by the game's names. `arrow` is where the arrow that shows its front starts, which points
along X. Like the parts, it goes along with the `move` that `stamp` answers. Fails for one from a larger designer or another version of the game.
The open blueprint stays as it is.

### `stamp`

Where it would go: `turns` of 90 degrees, `point`, `mode`?, and `part`?, `fine`?, `nudge`? and `shown`? as for `carry`. `fine` is Ctrl. None of
the ghosts has the id of a part that is on screen, so there is nothing to hide.

- `mode` is one of the `modes`, or missing for the first. The middle of its box stands on the point, on a 1 m grid, or beside a foundation that is pointed
  at within 1 m of its edge, unless `fine`.
- With `Blueprint Snap`, it goes against the side of another blueprint that `part` belongs to, in line with its middle, or slides along
  that by whole metres with `fine`. Only blueprints placed since this one was opened count, because a file doesn't say which parts came together.
- With `Auto Connect`, the open ends of its belts, pipes and tracks join what is near.

Answers `carried`, with the parts that are to come as `ghosts`, the new lines and switch controls among them, and also `lines` (how many
ends are connected), `locked` (how many of those stay as they are) and `extra` (what the new parts cost on top of `cost`).

### `build`

The click. If the last `stamp` showed connections that aren't locked, it locks them and answers `locked` with `lines`, and the blueprint can still be
moved. Otherwise it builds what the last `stamp` showed, as one edit, and the blueprint stays in hand. That answers `changed` with
`done` and `notes`. Fails like `drop`. Another mode than Auto Connect, or `hold` again, lets go of the locked ones.

## Machines (`machines.ts`)

### `machine`

`id`. What one part is set to. Answers `machine`:

| Field | What it is |
| --- | --- |
| `type`, `name` | the part |
| `recipe` | class path, or null |
| `recipes` | what it can make, in the game's groups and order: `{path, name, group, seconds, ingredients, products}`. Empty for other parts |
| `fuels` | what a generator burns at its clock speed: `{item, name, perMinute, water?, waste?}`. `water` is in m³ a minute, and `waste` is `{item, name, perMinute}`. Empty for other parts |
| `clock` | null for parts without a clock speed, or `{percent, shards, sloops, maxSloops, canOverclock, canBoost, maxPercent}` |
| `power` | MW: `use?`, `production?`, or `min?` and `max?` when it varies |
| `sign` | null for other parts, or what it shows, as `sign` below takes it, and `layouts` to choose from: `{id, texts, icons}` with the names of what each has room for |
| `splitter` | null for other parts, or `isProgrammable` and `outputs` from left to right: `{output, side, items}`, see `splitter` below |
| `elevator` | null for other parts, or for an elevator and its stops `id`, `song`, `songs` (`{id, name}`) and `floors` from bottom to top: `{id, name, icon, color}`, see `elevator` below |
| `options` | null for other parts, or what a priority merger, valve, power switch, station, light, light panel, door, portal or machine is set to, as `options` below takes it. A light panel also has `lights`, how many are wired to it. Ceiling lights and wall floodlights have null, because only a panel or `paste` sets them |
| `railSwitch` | null for other parts, or for a switch control `position` and `count`: which of its tracks trains take, from left to right and from 0, and how many there are. `turnSwitch` sets it to the next |
| `readings` | null for other parts, or the numbers that the game shows about it: `groups` of `{title, rows}`, and a `note` such as why a signal can't work. A row is `{name, value, share?}`, with `share` from 0 to 1 for how full its bar is |
| `canCopy`, `canPaste` | whether `copy` takes its settings, and whether `paste` has some for it |

An ingredient or product is `{item, name, amount, perMinute}`. `seconds`, `perMinute` and `power` are at
the machine's clock speed, and products count its Somersloops.

### `copy`

Remembers what the part `id` is set to: the recipe, clock speed and Somersloops of a machine, or what a sign, splitter,
priority merger, light or light panel has. Answers `copied` with a `message` for the player. There is one memory for each kind
of part. Lights and light panels share one, and so do parts on a lift and on the floor.

### `paste`

Sets the parts `ids` to what was copied from their kind. Answers `changed` with a `message`.

### `clock`

`ids`, `percent?`, `sloops?`. Sets the clock speed and Somersloops. The power shards that the speed
needs are put in or taken out. Answers `changed` with `notes`, such as for a value that was too high.

### `sign`

`ids`, and any of these. The rest stays as it is.

| Field | What it is |
| --- | --- |
| `layout` | class of the layout, such as `BPW_Sign2x1_1_C` |
| `texts`, `icons` | by name, only the ones that change. An icon is its number in the game's library |
| `foreground`, `background`, `auxiliary` | linear red, green, blue and alpha. Can be above 1 |
| `glow` | 0 to 3 |
| `gloss` | 0 or 1 |

### `splitter`

`ids`, `output` and `items`: what may leave there, as class paths of items or of the catalog's `rules`. The outputs
are 2 for left, 0 for the middle and 1 for right, as the game numbers them. A smart splitter takes the first of
`items`, and "None" without one. A programmable one has room for 64 in all.

### `turnSwitch`

`id` of a switch control. Sets it to its next track, and after the last one to the first, as E does in the game. Answers `changed`.

### `elevator`

`id` of an elevator or one of its stops, and any of these. Without a name, a floor is named after its height again.

| Field | What it is |
| --- | --- |
| `song` | the music in the cabin, one of the `songs` that `machine` lists |
| `floor` | `id` of its stop, and `name`, `icon` (the game's number, or -1 for none) or `color` (red, green, blue and opacity) |

### `options`

`ids`, and any of these. A part takes only the ones that `machine` has for it, and the rest stays as it is.

| Field | What it is |
| --- | --- |
| `priorities` | priority merger: 0 for low to 2 for high, for the middle, right and left input |
| `flow` | valve: the most it lets through, 0 to 600 m³ a minute |
| `isOn` | power switch, light and light panel |
| `tag` | power switch: the name on its sign, 20 letters at most. Empty turns the sign off |
| `group` | priority power switch: 8 turns off first when power runs short, 1 last, and 0 never |
| `isLoading` | station: whether it fills vehicles or empties them |
| `replacesFuel` | truck station: whether vehicles get its fuel in place of another kind that they have |
| `color` | light and light panel: which of the seven light colors of a world, from 0 |
| `intensity` | light and light panel: 10 to 100% |
| `isNightOnly` | light and light panel: whether it's off during the day |
| `door` | door in a wall: 0 for automatic, 1 for always closed, 2 for always open |
| `name` | portal: its name. Empty gives it the usual one again |
| `isPaused` | machine, generator, drone port and AWESOME Sink: whether it's on standby |

A light panel sets the lights that are wired to its light connector to all of its own settings, as far as the next panel or
power switch.

## Hypertubes (`ride.ts`)

### `ride`

Where hypertubes take the player. Nothing is needed. Answers `ride` with:

| Field | What it is |
| --- | --- |
| `ways` | every tube of the blueprint, and every way through its junctions and branches |
| `entrances` | the end where the player gets in, by the id of the entrance. Those that no tube is joined to are missing |

An end is two numbers: which of the `ways`, and 0 or 1. A way has `points`, which are x, y and z of places along its
middle after each other, from end 0 to end 1. Its `on` has a list for each of its two ends: the ends where the player can go
on from there, the usual one first. An empty list is the way out.

## A railway or road kit from one straight (`railkit.ts`)

The open blueprint is a straight railway or a rectangular foundation road. A kit is turns, hills, turns on a hill,
splits, mergers and junctions that look the same and go on from each other. Nothing here changes the open blueprint. After an edit of it, ask for `kit`
again, or for `kitPiece`, which is always made from how the straight is now. What the pieces are and aren't is in `docs/railroad-kit.md`.

### `kit`

Makes all pieces, about 130. That takes about a second, and up to three when the straight has a lot around it.

| Field | What it is |
| --- | --- |
| `singleTrack`? | set to true to build a matching one-track kit from the right side of a two-track straight. Omit for the original layout. Applies to previews and saves until the next kit request |
| `oneWay`? | set to true to use the right side of a road. The default is the full width. Road replies have zero tracks and report deck width in cm. See [road kits](../../docs/road-kit.md) |
| `mark`? | the designer that the pieces have to fit in, 1 to 3. Missing for the straight's own |
| `slope`? | how steep the hills are at most, in degrees. Missing for 2 m up for every foundation (14°), which is also the most, as trains can't climb steeper hills |
| `turns`? | the turns to make besides the one of 90, in degrees up to 45. Missing for 1, 2, 3, 4, 5, 10 and 15 |

Answers `kit`: `straight` (`{length, width, tracks}` in cm), `mark`, `slope` (what the hills climb), `groups` in the order to show, `notes` as in
`changed`, and `pieces`. A piece is `{id, name, group, state, message?, same?, parts, cost, icon?, color?}`:

- `state` is `ready`, `changed` for one that isn't quite what its name says or that needs others to be whole, such as the middle or an arm of a junction, or `impossible`.
  `message` says why, or how to put it together, for the player.
- `same` is the id of the piece that this one is when it is turned right round, so the player can do without it.
- `parts` is how many, and `cost` as in `held`. Both are empty for an impossible one.
- `icon` and `color` are what the saved blueprint gets, as in `about`. An impossible one has neither.

The pieces come in the order to show, with left and right, or up and down, after each other. Fails for a slope or turn that can't be, and when the open
blueprint has neither a suitable road nor a level straight railway without switches or stations. The kit from before stays then.

### `kitPiece`

`id`. How one piece looks, to show by itself. Answers `kitPiece`: `id`, `name`, `room`, `added`, `removed` and `shapes` as in `opened`. No part of the open
blueprint has the ids of these parts. `room` is larger than any designer for a T junction and a crossing. Fails for an impossible one.

### `saveKit`

Writes pieces as `<name> <name of the piece>`, such as `Main line Turn left 5 short`.

| Field | What it is |
| --- | --- |
| `folder` | the folder of a world, which has to be there |
| `name` | what their names start with. Spaces around it are left out, and without anything else it is an error |
| `ids`? | which pieces. Missing for all that can be made |
| `replace`? | true once the player agreed to replace the files in `exists` |

The description of each blueprint is the piece's `message`, so that it can be read in the game too, or else what it was made from.
When the open design has neither an icon nor a color of its own, each kind of piece gets one (`src/railkit/looks.ts`), so that they are easy to tell apart in the build menu.

Answers `kitSaved`: `paths` that were written, and `exists`. Files from an earlier kit are replaced without a question, when nobody
changed the parts or the settings since. If any other file is in the way, nothing is written, and `exists` lists those. Whatever is replaced goes to the backups first.

## Menus and blueprint screens (`screens.ts`)

### `catalog`

Everything the menus list. It is about 600 KB, so ask once, at the start.

| Field | What it is |
| --- | --- |
| `categories` | `{name, groups}` in the game's order. A group is `{name, materials, parts}`, `parts` being types |
| `parts` | by type: `{name, fullName, about, facts, material?, cost, perLength?}`. `cost` pays for each started `perLength` cm. `about` is the game's own description, read from the person's installed game, or empty when it isn't found. `facts` are lines of `{name, value}` in the order to show, such as `Speed` and `60 items a minute` |
| `items` | by class path: `{name, icon?, isSolid}`. Belts carry the solid ones |
| `rules` | what a smart splitter can have in place of an item: `{path, name, about}` |
| `icons` | for blueprints: `{id, name, type, icon}` |
| `designers` | `{mark, name, size}`, `size` in metres |
| `materials` | `{id, name}`, such as `material:Concrete Foundation` |

A cost is a list of `{itemPath, amount}`. An `icon` is the game's own path to the picture.

### `worlds`

The blueprints in the game's folder. Answers `worlds`: `folder`, and `worlds` as `{name, categories, blueprints}`,
newest first, with the blueprints by name. A blueprint is `{name, path, date, modified, description, icon?, color?, subcategory?}`,
with the id of the subcategory it is in. `modified` is the date as a number, to sort by. A category is `{id, name, iconId?, icon?, subcategories}`, and a subcategory `{id, name}`, in the
order to show. The ids stay the same when the names change.

The categories are the designer's own, in `categories.json` beside the hotbars. The game keeps its own in the saves of the
world, which are never written. When there is a newer save than the last time, what was sorted in the game since then
is done here too, and `game-categories.json` keeps where the game had each blueprint. `reading` is `true` while that
goes on: ask again a little later.

Each save is read by a second run of this program, `helper.mjs --categories-of <save>`, which prints the categories and
ends. When Unreal closes, it is stopped. It has little memory, so a damaged save can only stop that run. It has to be a program: a thread without memory
ends the whole helper. While a save is open here, Windows refuses some ways of writing it, so it is read in one go (25 ms
for 100 MB), and never while the game or its server runs, or when Windows doesn't tell. `gameRuns` is `true` then: the
categories are those of the last time. A save that isn't whole, or has no categories, is tried again once a save has changed.

### `sort`

One change to the categories of `world` (the name of its folder), which is kept at once. `id`? is a category or a subcategory.

| Field | What it does |
| --- | --- |
| `add`? | `true` adds a subcategory to the category `id`, or a category without `id`. The answer has its id as `added` |
| `remove`? | `true` takes `id` away. Fails while blueprints are in it |
| `blueprint`? | the name of a blueprint that goes to `id`, or out of all categories without `id`. In a category it goes to the first subcategory, which is made if there is none |
| `name`?, `iconId`? | for `id`. Fails for a name that is taken there, also in other capitals. Only a category has an icon |

Answers `worlds`.

### `beside`

`path` of a saved blueprint in hand. Answers `beside`: the same `path`, `blueprints` as in `worlds`, which are those of its
subcategory with itself among them, and `next`?, the path of the one after it that fits in the open designer. After the last
comes the first. A blueprint that isn't sorted has the others that aren't beside it, and one that is gone has none.

### `new`

`mark` (1 to 3). Starts an empty blueprint in that designer. Answers `opened`.

### `about`

The blueprint as a whole. Answers `about`: `name`, `description`, `iconId`, `icon?`, `color`
(`{r, g, b, a}`, linear), `mark`, `room`, `parts` (how many), `cost`, `unknown` (kinds of part without a
known cost), `problems` (`{id, name, text, severity}`), `isChanged` and `swatches` (`{id, name}`, metal
finishes too). It checks every part, so ask when the screen opens, not while the player points.
The `id` of a problem is always a part that is on screen, so a click on it can select the part and look at it.

### `settings`

`description?`, `iconId?`, `color?`, `mark?`. Changes those, as one edit. Answers `about`. When `room`
is another size, draw the room again. `name?` only counts for a blueprint that was never saved, and is no edit.

## Adding calls

Put them in a new file that exports a function: it takes the `Host` in `host.ts` and returns the calls
by name, as `machines.ts` does. Add it to `calls` and its types to `Request` and `Reply` in `session.ts`,
and describe each call here, under a heading with its name. A test looks for the heading.

- Edits return a new blueprint and hand it to `host.commit`, which adds the undo step and the answer.
  Never change an object of a blueprint in place: undo and the rules rely on the old ones.
- Anything remembered about the open blueprint has to be forgotten in `host.watch`.
- Errors with a message for the player are thrown.
- What the player waits for while pointing has to answer in a few ms, also with 2,000 parts.
