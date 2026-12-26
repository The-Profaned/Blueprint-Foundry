# Parts catalog

`src/catalog/data/*.json` is generated from an installed copy of the game. Don't edit it by hand.

    node tools/catalog/build-catalog.mjs <Docs/en-US.json> <dump.jsonl> <game version>

- `en-US.json` is the data file the game ships, in `CommunityResources/Docs`: names, costs, recipes, power, clearance.
- `dump.jsonl` holds the game's packed definition files as text, one `{path, exports}` per line, with
  models reduced to their bounds: connection points, saved components, model placement, menu categories.
  The scripts that made it aren't in this repository.
  Neither input belongs in this repository.

## What is checked

- `src/catalog/catalog.test.ts` compares every part in the sample blueprints with the components the game saved for it.
- Clearance boxes and connection points were compared with `src/rules/placement.json`, which comes from
  the public modding files. The boxes match for every part compared. Some connection points differ, and there this catalog is right: Power Poles Mk.2 and Mk.3 connect
  at 760 and 885 cm, not 700, and the third opening of the hypertube T-junction is at 120°, not 90°.

## What the game's files don't settle

`unconfirmed` on a part names the values to be careful with (see `PartDef`). Beyond those:

- **Category names** come out of this as the game's text keys. The script below puts in the names a player sees.
- **`maxWires: 1`** is inferred. The game leaves the number out when it equals its default, which its headers don't state.
- **Parts without `menu`** aren't in the game's data file. Some are old versions. Others the game builds by itself,
  such as a splitter placed on a lift. Their values come from the packed files alone.
- **`moving` connections** have no fixed place. Which end of a belt or lift is the input comes from the game's headers.

## What parts hold, lift and burn

`src/catalog/data/facts.json` comes from the same data file, and needs the other data to be there:

    node tools/catalog/facts.mjs <Docs/en-US.json>

## Materials, category names and recipes

`src/editor/materialSets.json` lists the parts that are the same shape in different materials, as the game's
own `MaterialDesc_*` files pair them. `unreal/helper/recipeGroups.json` has the recipes of the machines in the game's
groups and order. Both are written, and the category names are brought up to date, by:

    node tools/catalog/looks.mjs <folder>

The folder has `MaterialDesc_*`, `BC_*`, `SC_*`, `Cat_*`, and every recipe and what it makes, as JSON from CUE4Parse, and the English text table as
`text-en.json`. It doesn't belong in this repository either.

`src/blueprint/signs.json` has the layouts of signs, and what a new sign shows. It's written by

    node tools/catalog/signs.mjs <folder> <signs.json>

from `SignTypeDesc_*` and `Build_StandaloneWidgetSign_*` in a folder like that one, and the `signs.json` that
[look-and-feel.md](../../docs/look-and-feel.md) describes, for what each layout has room for.
