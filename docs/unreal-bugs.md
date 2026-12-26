# Bugs in the Unreal designer

Take a bug out of the open list only once the fix was rechecked in `main`.

Last checked on 2026-12-25.

- **Helper (H):** run and tested. All are fixed.
- **Unreal code (U):** found by reading the code. **They weren't tried in Unreal while looking for them.** "Sure" means the code leaves little doubt; "likely" means it depends on something in the engine that should be tried.
- Paths are under `unreal/Source/BlueprintDesigner` unless they start with `unreal/`.

## Open Unreal bugs, most serious first

None known.

## Fixed in `main`

Rechecked by reading: U18 (Esc while dragging a sign's color could crash), U19 (words still being typed were lost when a file was dropped), U20 (the icon list of one sign opened in front of the next), U21 (the machine screen showed the settings from before an undo), U22 (a second quick click was ignored), U23 (another item for a full programmable splitter was dropped without a word), U24 (an older answer put back what the last click had changed), U25 (after two quick changes, a screen never showed the helper's answer) and U26 (signs and switch names that differ only in capital letters shared one picture).

Rechecked by reading. The last column says what was also tried in Unreal when it was fixed.

| Id | What it was | Tried in Unreal |
| --- | --- | --- |
| U1 | Closing the window threw unsaved work away without asking | the check `recover.txt` covers Quit |
| U2 | A stopped helper went unnoticed | yes, by ending the helper |
| U3 | O while the E wheel was open left a screen without a mouse | not known |
| U4 | Cancel on the replace question still let Ctrl+S replace the file | not known |
| U5 | Packaging deleted the installed program first (see U16) | not with the program open |
| U6 | A big selection froze the picture while the helper was busy | yes, in the checks |
| U7 | The Settings screen couldn't be left after the helper stopped | not known |
| U8 | A leftover answer could skip the "unsaved changes" question | not known |
| U9 | A damaged model file could crash the program | no |
| U10 | A damaged settings.json lost its other settings. It is now copied to `settings.json.damaged` first | no |
| U11 | Right Ctrl and right Shift didn't do what the left ones do. Lining up stays on left Ctrl only, as that is the game's own key | no |
| U12 | An exact field ignored a number that was entered before | yes, in the panel check |
| U13 | Quit, New and Open did nothing after the helper had stopped. The message now says what to do, and Quit works | not known |
| U14 | Work that came back was saved to another file than before | no |
| U15 | "Open from another folder" right after the start pushed recovered work aside. The buttons now wait | no |
| U16 | Packaging could leave no program when the last rename failed | no |
| U17 | The dismantle filter still turned other kinds of part red | not known |

## Helper bugs, all fixed

| Id | How serious | What happened | File in `unreal/helper` |
| --- | --- | --- | --- |
| H1 | high | Ctrl+S and then closing Unreal while answers were waiting: the helper stopped at the first answer nobody read, and nothing was saved | `main.ts` |
| H2 | high | Closing or a crash of Unreal lost every unsaved change. They are now kept in the `unsaved` folder | `main.ts`, `session.ts` |
| H3 | high | A file that the game had changed since the last save was replaced without a question (with a backup). It now asks once | `session.ts` |
| H4 | medium | Errors were printed where Unreal may take them for answers, see U2. They now go to `helper.log` | `main.ts` |
| H5 | low | After save, undo and redo it said "unsaved changes" | `session.ts` |
| H6 | low | Parts being carried couldn't be put down after Ctrl+S | `session.ts` |
| H7 | low | A failed save showed "ENOENT: no such file" and the like | `session.ts` |
| H8 | high | One damaged note in the `recovery` folder, such as after a power cut, hid all unsaved work at every start | `recovery.ts` |
| H9 | medium | After a restart of the PC, Windows could give the number of the crashed helper to another program. The work was then taken for open and not brought back | `recovery.ts` |
| H10 | medium | After an undo, the kept copy could be the version before the undo, or there was none after a save | `recovery.ts` |
| H11 | medium | After "Don't save", work was no longer kept if the player then cancelled the file dialog or the other file didn't open. Work replaced without a question was deleted | `recovery.ts` |
| H12 | low | Nothing told Unreal where recovered work was last saved to, see U14 | `session.ts` |
| H13 | low | Materials kept in the hotbar became dead slots when they got new names | `hotbars.ts` |
| H14 | medium | A line was started on a machine and an undo then moved that machine: the line was built from the old place, but saved as joined. Also in the web editor | `src/editor/drawing.ts` |
| H15 | medium | On a line with long pieces, a splitter, junction or pump could be built a few centimetres from where it looked for the line. It then stood on the line without cutting it, and nothing was said | `src/rules/onLine.ts` |
| H16 | medium | A hypertube junction or a pump near a bend cut the line where it bends, which left a piece that bends too tightly. It is now refused there | `src/rules/onLine.ts` |
| H17 | low | Pieces of exactly the shortest length were called too short after the cut, and a cut next to a bend could leave a sliver of pipe | `src/rules/onLine.ts` |
| H18 | medium | A throughput monitor kept the name of its old belt, and its old distance, after it or the belt was moved, copied, mirrored or replaced | `src/editor/onLine.ts` |
| H19 | low | A splitter could be put where a monitor stands, which left the monitor on no belt. It is now refused, though what the game does there isn't known | `src/rules/onLine.ts` |
| H20 | low | A splitter or pump that was moved onto a line stood there unjoined without a word. It now gives a warning | `src/rules/onLine.ts` |
| H21 | medium | A pump, valve or junction could be put on the end of a pipe that is in a floor hole. The end was then joined to it and still tied to the hole | `src/rules/onLine.ts` |
| H22 | medium | A mirrored or repeated line that touched the end of a line in a floor hole was joined to it, while the hole still held that end | `src/augment/connections.ts` |
| H23 | high | A floor stop that was moved or copied along an elevator wasn't in the elevator's list, so the game wouldn't have known whose stop it is. Moved stops also kept their old place in the list, and their old height as a name | `src/editor/settle.ts` |
| H24 | medium | An elevator that was moved, copied, mirrored or repeated without its stops selected left them behind, and a sign its pole | `src/editor/operations.ts` |
| H25 | low | A sign whose pole was removed kept an empty entry for it | `src/editor/operations.ts` |
| H26 | low | A click while the camera turned could build an elevator or sign pole without its plain shape. Only seen without exported models | `hands.ts` |
| H27 | high | Work older than 150 seconds could be given to several programs that start together | `recovery.ts` |
| H28 | medium | After a crash while work was being brought back, the next start said nothing about it | `recovery.ts` |
| H29 | medium | Unsaved work that couldn't be written wasn't tried again until the next edit, not even at closing | `recovery.ts` |
| H30 | medium | A save that failed at the second file could leave half of the original on a full disk, and a finished save could be called failed | `desktop/blueprints.ts` |
| H31 | medium | The rules of a smart or programmable splitter in a lift stayed on the wrong sides when it was mirrored | `src/augment/mirror.ts` |
| H32 | high | A belt, pipe or hypertube drawn to or from a support that already held the end of another one stopped there without joining it | `src/editor/drawing.ts` |
| H33 | low | With supports stacked over each other, a hypertube entrance could go on the tube of the wrong one | `src/rules/onLine.ts` |
| H34 | low | A light panel didn't set the lights behind a double wall outlet | `src/augment/options.ts` |
| H35 | low | A door that was always open or closed went back to automatic when its wall got another material | `src/editor/materials.ts` |
| H36 | low | Setting the color a floor of an elevator already had made another step to undo | `src/editor/elevators.ts` |
| H37 | low | The clearance boxes took longer to work out than the hologram itself in a big design: 15 ms with 5,000 parts, now 2.4 | `src/rules/outlines.ts` |
| H38 | low | Pointing at a pole or machine to dismantle it left out its power lines, both in red and in what is paid back, though they come down with it | `hands.ts` |
| H39 | low | The hologram of a floor hole wasn't as long as the floor is thick | `hands.ts` |

Also asked about the recovery: it never saves over an original, because it writes only in its own folder and the first Ctrl+S afterwards asks. Two designers open at once each keep their own work, and when both start together only one gets what was left. If two crashed, the second one's work comes at the start after that.

Left as it is: the helper believes odd values that Unreal never sends, such as a description that is a number. The save then fails or is refused; none of those tried put a file on disk that couldn't be read back.

## What was tested in the helper

- Nearly every call with 14 kinds of bad values in each field: no crash, and a call that failed never changed the blueprint.
- 175 random sessions on seven blueprints, 128,388 calls with 1,745 saves. Each answer was replayed the way Unreal does it: no part missing, doubled or in the wrong place, and no shape missing.
- Every save read back with the same parts and settings. Undoing everything gave the original files byte for byte, in all 175.
- 11,600 parts: pointing takes 10 to 35 ms, open and save about 1 s, carrying everything about 1 s.
- Parts on existing lines: 5,900 random steps on the samples and on 40 drawings of curved belts, pipes and hypertubes, with undo, redo, move, copy, mirror and save. After each step no joint was one-sided, no piece too short or too tight, no monitor on the wrong belt, and undoing everything gave the same file.
- Lifts and pipes in floor holes: 10,200 random steps of drawing, moving, turning, copying, mirroring, deleting, upgrading and cutting, with undo, redo and save. After the fixes for H21 and H22, the last 7,200 never left a hole and a line that disagree.
- Machine settings: 2,100 random steps on 11 kinds of machine. Each setting changed only itself, no other machine was touched, and taking the Somersloops out gave back the same data.
- Elevators, floor stops and rows of signs: 7,200 random steps after the fixes for H23 to H26 left no wrong list, and undoing everything gave the same file.
- Smart and programmable splitters: every item and special rule once on each of the 4 kinds, and 582 random changes with save and reopen, then mirrored, turned, copied and repeated. Every output kept its rules and its side, and the file checker had no complaint.
- Priority mergers, valves, switches and stations: 300 random changes with save and reopen, then moved, turned, copied, repeated and mirrored. Every yes and no was right, both as read and as written, each input kept its priority on its side, every flow from 0 to 600 came back to a tenth, and undoing everything gave the same file.
- Lights and light panels: 40 random designs with panels, poles, towers, outlets and switches wired at random, loops too, and 480 changes. Each panel set exactly the lights behind it.
- Copied settings: 1,800 random steps on every kind of part that has them. Only parts of the same kind took them, and undoing everything gave the same file.
- Floors and music of elevators: 369 random changes among 1,680 random steps of building, adding stops, copying, mirroring, repeating, removing and undoing. No floor or elevator lost what was set, and undoing everything gave the same file.
- Standby, doors and portal names: every part that has them, set and set back. The types, lists and yes/no flags match the class data, and a part that was set back gives the same file as before.
- Every kind of part, 530 of them, by hand: 18,000 random steps of building, painting, new materials, moving, copying, mirroring, repeating, upgrading, exact places and undo. No blueprint had a fault that the strict file checker knows, and undoing everything gave the original files.
- Holograms against what the click builds: 36,000 random key presses. The same kind of part, place, colors and cost each time, after H39. After H38, what is marked for dismantling, and what it gives back, is exactly what goes. For carried groups, 1,747 drops matched what was shown.
- `main.test.ts` starts the built helper as Unreal does. It wasn't run on Windows.

## What the web app can do that the Unreal app can't yet

1. Ask before closing with unsaved changes. Done.
2. Go from a problem to its part: the web app selects the part when its problem is clicked. Done, on the settings screen.
3. Type the exact position and heading of one part. Unreal can only move by a distance. Done.
4. Type the length of a beam that is already there. Done.
5. Move and turn with handles, in steps of 1 cm to 8 m. Unreal nudges by 1 m or 0.5 m.
6. See the design from outside with a camera that circles it. Jumping to the selection is done (Home).
7. Open a blueprint by dropping its files on the window. Done. A file dropped while the program still starts is ignored without a message.
8. Redo with Ctrl+Y. Done.
9. Choose another models folder from inside the program. Done, under Settings.

Only in the Unreal app: clock speed, power shards and Somersloops (E on a machine).
