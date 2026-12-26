# Would the game load what we save?

The game (1.2.6) loaded and built six test blueprints made by this app. It saved the first one again with the same parts, places, recipes and joints as ours. What that didn't cover is checked as below, and some of it no check can settle.

## The checker

`src/filecheck/check.ts` judges the two files of a blueprint as if the game had saved them. It shares no code with the parts of the app that write them. Its rules come from:

- **The game's class data**, in `src/filecheck/gameClasses.json`: which components each part has, which properties each class saves (the `SaveGame` mark in the headers), their types, and their defaults, which the game leaves out.
- **Seven blueprints that the game saved**, for everything they have in common, such as names, flags, order and version numbers. All seven passed untouched. Three of them are among the samples in `src/blueprint/fixtures`.

It checks that every reference names something in the file, that both ends of a joint, wire, floor hole or elevator stop name each other and are in the same place, and that recipes, clock speeds and inventories fit the machine and the header fits the parts.

`src/filecheck/app.test.ts` runs it on every kind of part with every height and angle, on lines of every kind between every kind of connector, on mirrored, repeated and upgraded copies of those, and on every recipe and clock speed. `unreal/helper/random.test.ts` runs it on what random sessions save.

After a game update, write the class data again. The command is at the top of `tools/saved_data.py`.

## What it found

All fixed on 25 December 2026:

- Storage containers, generators, splitters, freight platforms and some others didn't say which of their inventories is which.
- Lights named their power use in a property that the game never saves.
- The thickness of a sign's pole was tagged unlike the game's own values, so the game might have skipped it.
- Moved, mirrored and upgraded power lines kept the end points of the old place in one of two lists.
- Floodlights at their usual angle saved it, and new components came before older parts in the file.
- Settings that are on in a saved file were read as off. Saving kept them, but some lifts were drawn wrong.

## Settled by reading saved worlds

Read on 25 December 2026, in files of version 60 unless it says otherwise. The checker knows each of these.

- **Lines between power towers** have two entries in `mWireInstances`, one for each arm, and stand at the second end of the first. The arms are 610 cm to either side of the middle, 2,450 cm above the tower's connection. All other lines have one. The two connections of a tower name each other in `mHiddenConnections`.
- **Train stations and platforms** have a track of their own, `Build_RailroadTrackIntegrated_C`, named in `mRailroadTrack`. It starts at the platform's +X end, is never turned, and has two spline points 1,600 cm apart with tangents of 1,200 cm. `PlatformConnection0` and `1` name `TrackConnection0` and `1` in `mRailroadTrackConnection`, and the platform next to them in `mConnectedTo`.
- **Signals** name the ends of the tracks at their place. `mGuardedConnections` has those that point along the signal's +X, which belong to the tracks behind it, and `mObservedConnections` those that point back. A switch control has the end that points along its +X in `mControlledConnections`, only one. Where several do, because tracks end there that aren't joined, the app takes one that parts and that no other control names. That end names all the branches, and each branch names only that end. The branch that the switch is set to is `Position` in `mSwitchData`, counted from 0, which is left out for the first. The headers say that the game keeps the number when a branch is drawn and the list is sorted again, and goes back to 0 when a branch is taken away. So do we. A mirrored switch stays set to the same track. Before save version 50 the control names its end in `mControlledConnection`, without a list, and the end of the track has the position, as `mSwitchPosition`. A file keeps the form it came with. `mOwningConnection` is never saved.
- **Smart and programmable splitters** save `mSavedDirections` as out, in, out, out, and the priority merger as in, out, in, in, with three zeros in `mInputPriorities`. Without rules of their own they have no `mSortRules`.
- **Priority mergers** list a priority for the center, right and left input, in this order, from 0 for low to 2 for high. This is from the game's own screen: its three sliders are number 0 (center), 1 (right) and 2 (left), go from 0 to 2, and start at 0 with the word "Low".
- **Legs** of machines, storage and some other parts: `mCachedFeetOffset` of their `FGFactoryLegs` has a `FeetIndex` and an `OffsetZ` for each foot, by the numbers in the names of the sockets (`foot_04` is 4). The offset is how far the ground under the foot is above or below the part, measured when it is built: about 0 on a flat floor, and -200 for refineries that stood 2 m above it. New parts have 0 for each. Mirroring gives each foot the offset of the one on the other side, by the places of the sockets in the game's models (`src/augment/data/feet.json`). That the turn of the legs' own component doesn't count for these places is inferred from the floodlight tower. The third foot of the Biomass Burner and of the Resource Well Pressurizer have no partner and keep theirs. That a part which hangs in the air gets longer legs when the blueprint is placed isn't known.
- **Machines** have a slot in `InputInventory` for every belt and pipe that goes in, also when the recipe takes less. The game adds one that is missing.
- **Empty inventories** list their slots, with a size of 0 or the limit for fluids: storage containers (24 and 48), freight platforms (48, or one of 2,400,000 liters), Dimensional Depot, AWESOME Shop (30), generators, truck station, drone port, and splitters and mergers of every kind (9). The AWESOME Sink only names its coupon, and the fuel inventory of the power augmenter has nothing.
- **InventoryPotential** without shards has only the sizes 1, 1, 1. Train stations, platforms, pumps and valves have no such component, and `mInventoryPotential` names nothing. The class data says otherwise, so both generators in `tools` make an exception for them.
- **Elevators**: the connection of each stop and that of the elevator, whose name ends in a space, name each other in `mHiddenConnections`. Their floors keep a name, an icon (-1 for none) and its color in `mFloorStopInfos`, from low to high, and the music is `mSongID`, which is left out for the first song. Worlds of version 52 have floors with all three set and other music.
- **An empty `mFluidBox`** isn't saved (seen in version 42), so new pumps, valves and buffers have none. A valve that is fully open has no `mUserFlowLimit` either.

Left out on purpose:

- What only a running factory has: transfer times, `mIsProducing`, `mCurrentInputIndices`, `mItemToLastOutputMap`, and `mTargetConsumption` and `mBaseProduction` in `powerInfo`.
- `mIsOrientationReversed` of a platform, because no rule for it was found.
- The third rail in the hidden connections of a station, and `mInfo` of truck stations and drone ports. Both name objects of the world.
- `mInventory` and `mFuelInventory` of truck stations. Version 52 saved them, but the headers of today's game don't mark them.

## What still rests on a guess

These follow the class data, but none of those blueprints shows one, and neither did the worlds that were read. Most uncertain first:

| Parts | What to compare |
| --- | --- |
| Splitters and mergers built into lifts | `mSavedDirections` was seen for a splitter fed from below and a merger that lets out at the top. Which entry belongs to which connection, a splitter fed from the top, and the smart, programmable and priority ones weren't. We save the same list for all. The game's screens call side 1 right and side 2 left for splitters and priority mergers alike, and so do we. Which connection that is on a lift isn't known |
| Automated biomass burner, nuclear generator, fluid truck station, portals, medical and hazard storage | The slots of their empty inventories. We save no list |
| Buffer stops | Whether its `TrackConnection0` and the end of the track name each other in `mConnectedComponents`, as two tracks do. The class data has that connection, 3 m along the stop's +X, as its `mConnection`, but no saved world that was read has a stop. We join them |
| Hypertube floor hole | `mConnection0` and `mConnection1`, and what the tubes name. We join none |
| Signs that were never edited | Every sign in the worlds was edited, so what an untouched one has isn't known |
| Lights and light panels that were set | `mIsEnabled` and `mLightControlData`. We leave out each value that is as on a new one, like the game does with paint and with the tops of lifts |
| Doors that are always closed or open | `mDoorConfiguration`, and `mDoorState` as open for one that is always open. The headers mark both for saving, but no file that was read has a door like that |
| Portals with a name | `mPortalName`, written the way the game saves the names of train stations, and `mLastEditedBy`. The headers mark both for saving, but no file that was read has a portal |
| Machines, generators and the AWESOME Sink on standby | `mIsProductionPaused`, right after the clock speed that is set. Older worlds have manufacturers like that, but no file of version 60 was found. Whether the game keeps it when it saves a blueprint isn't known either |
| Truck stations that keep the fuel vehicles have | `mForceVehicleFuelType`, right after `mIsInLoadMode`, as no. The headers mark it for saving, and yes is the usual. The truck stations that were read all have the usual setting |
| Pole of a sign | Whether `mPoleScale` is there for each size of sign. We always save it. Only poles of the old kind were found |
| Doors, gates, switches, jump pads, power storage | Whether anything is saved at the usual setting in version 60. We leave it out. Lights and the radar tower save nothing extra |

Corner walls, roofs, stairs, barriers and other plain pieces have no example either, but the game saves them like the plain pieces that do.
