# Sounds for the Unreal app

Exports the game's own sounds from an installed copy to `unreal/sounds` in the models folder, where the app looks for them.
[look-and-feel.md](../../docs/look-and-feel.md) describes what it writes. The sounds are the game developer's work: keep them on
your PC, and out of this repository and the packaged app.

    dotnet build tools/sounds -c Release -o tools/sounds/bin/v1
    node tools/sounds/export.mjs [folder]

It needs .NET 10 and these variables. `DOTNET` may name another `dotnet`.

- `SATISFACTORY_GAME`: the folder of the game, which is only read.
- `SATISFACTORY_MODELS`: the models folder. Besides the exported models, with `unreal/parts.json`, it has:
  - `CUE4Parse`, the source of that library
  - `FactoryGame-fixed.usmap`, the mappings for this version of the game
  - `export/.data` with `oodle-data-shared.dll`, `zlib-ng2.dll` and `vgmstream-cli.exe`

`events.txt` lists the events to export. `Program.cs` says how to look for others.
