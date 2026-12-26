"""Writes src/blueprint/icons.json, the icons a blueprint can use, from the game data dump.

Usage: python3 -I tools/icons.py <dump.jsonl> <src/catalog/data> <src/blueprint/icons.json>

Each row is [ID, name, type, texture path], then 1 if the game's picker hides the icon.
"""
import json
import re
import sys

LIBRARY = "-Shared/Blueprint/IconLibrary.uasset"

# Groups that say nothing the icon's own name doesn't.
PLAIN_GROUPS = {"Icons", "Game", "Emotes", "MapIcons", "Backgrounds"}


def spaced(name):
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", name.replace("_", " ")).strip()


def main(dump, catalog, target):
    names, build_of, library = {}, {}, None
    for file, key in (("items.json", "path"), ("parts.json", "typePath")):
        with open(f"{catalog}/{file}", encoding="utf-8") as data:
            names.update((row[key].lower(), row["name"]) for row in json.load(data))
    for line in open(dump, encoding="utf-8"):
        if LIBRARY in line[:300]:
            library = next(e["Properties"]["mIconData"] for e in json.loads(line)["exports"] if "mIconData" in e.get("Properties", {}))
        elif '"mBuildableClass"' in line:
            exports = json.loads(line)["exports"]
            made = next((e for e in exports if e["Type"] == "BlueprintGeneratedClass"), None)
            build = next((e["Properties"]["mBuildableClass"] for e in exports if (e.get("Properties") or {}).get("mBuildableClass")), None)
            if made and build:
                build_of[f'{made["Package"]}.{made["Name"]}'.lower()] = (
                    build["ObjectPath"].rsplit(".", 1)[0] + "." + build["ObjectName"].split("'")[1]).lower()

    rows, guessed = [], 0
    for icon in library:
        described = icon["ItemDescriptor"]["AssetPathName"].lower()
        label = icon["IconName"]
        own = label.get("CultureInvariantString") or label.get("LocalizedString") or label.get("SourceString")
        name = names.get(described) or names.get(build_of.get(described, ""))
        if own and (icon["DisplayNameOverride"] or not name):
            name = own
        if not name:
            guessed += 1
            keys = label.get("Key", "").split("/")
            if keys[-1]:
                # "Ramps/DownCorner/8x1" becomes "Ramps Down Corner 8x1".
                name = " ".join(spaced(key) for key in keys if key not in PLAIN_GROUPS)
            else:
                name = spaced(re.sub(r"^(Desc|BP_EquipmentDescriptor)_?|_C$", "", icon["ItemDescriptor"]["AssetPathName"].split(".")[-1]))
            name = name or f'Icon {icon["ID"]}'
        # The game's test parts have no name but their class.
        if part := re.fullmatch(r"Build_(\w+)_C", name):
            name = spaced(part[1])
        row = [icon["ID"], name, icon["IconType"].split("ESIT_")[1], icon["Texture"]["AssetPathName"]]
        rows.append(row + [1] if icon["Hidden"] else row)
    rows.sort()
    with open(target, "w", encoding="utf-8") as out:
        out.write("[\n" + ",\n".join(json.dumps(row, ensure_ascii=False) for row in rows) + "\n]\n")
    print(len(rows), "icons;", guessed, "named from their key")


main(*sys.argv[1:])
