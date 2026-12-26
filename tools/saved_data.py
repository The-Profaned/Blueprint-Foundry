"""Writes src/filecheck/gameClasses.json: what the game saves with each kind of part.

Usage: python3 -I tools/saved_data.py <dump.jsonl> <FactoryGame.usmap> <en-US.json> <headers folder> <src/filecheck/gameClasses.json>

- The dump has the parts, their C++ classes and their components.
- The usmap lists the properties of every class and struct, with their types.
- en-US.json has the default values, which the game leaves out of a file.
- The headers (Source/FactoryGame/Public in satisfactorymodding/SatisfactoryModLoader) mark what is saved, with `SaveGame`.
"""
import json
import re
import struct
import sys
from pathlib import Path

PARTS = re.compile(r"^Build_", re.I)
SAVED_COMPONENTS = re.compile(
    r"FG(Factory|Pipe|Power|RailroadTrack)Connection(Component|Factory|ComponentHyper)|FGTrainPlatformConnection"
    r"|FGInventoryComponent|FGPowerInfoComponent|FGFactoryLegsComponent"
)
ADDED = "_GEN_VARIABLE"
# These have an InventoryPotential in the class data, but saved worlds of version 1.2 have none.
NO_SHARDS = re.compile(r"FGBuildable(RailroadStation|TrainPlatform(Cargo|Empty)|PipelinePump)")
TYPES = (
    "Byte Bool Int Float Object Name Delegate Double Array Struct Str Text Interface MulticastDelegate WeakObject LazyObject "
    "AssetObject SoftObject UInt64 UInt32 UInt16 Int64 Int16 Int8 Map Set Enum FieldPath Optional Utf8Str AnsiStr"
).split()
# Fields of the engine's own structs are all saved. Their headers aren't in the folder.
ENGINE_STRUCTS = {
    "SplinePointData": "/Script/Engine", "Transform": "/Script/CoreUObject", "Vector": "/Script/CoreUObject",
    "Vector2D": "/Script/CoreUObject", "Quat": "/Script/CoreUObject", "LinearColor": "/Script/CoreUObject",
}


def read_usmap(file):
    """{class or struct: (parent, {property: type})} and {enum: names}. The file is not compressed (see catalog/tools/fixmap.py)."""
    data = Path(file).read_bytes()
    versions = struct.unpack_from("<i", data, 15)[0]
    data, at = data[19 + 20 * versions + 4 + 9:], 0

    def read(form):
        nonlocal at
        value = struct.unpack_from("<" + form, data, at)[0]
        at += struct.calcsize("<" + form)
        return value

    names = []
    for _ in range(read("I")):
        length = read("B")
        names.append(data[at:at + length].decode("utf8", "replace"))
        at += length
    enums = {}
    for _ in range(read("I")):
        name = names[read("i")]
        enums[name] = [names[read("i")] for _ in range(read("B"))]

    def read_type():
        kind = TYPES[read("B")]
        if kind == "Enum":
            read_type()
            name = names[read("i")]
            return [kind, name] if name in enums else ["Byte"]
        if kind == "Struct":
            return [kind, names[read("i")]]
        if kind in ("Array", "Set", "Optional"):
            return [kind, read_type()]
        return [kind, read_type(), read_type()] if kind == "Map" else [kind]

    result = {}
    for _ in range(read("I")):
        name, parent = names[read("i")], read("i")
        read("H")
        properties = {}
        for _ in range(read("H")):
            read("H"), read("B")
            key = names[read("i")]
            properties[key] = read_type()
        result[name] = (names[parent] if parent >= 0 else None, properties)
    return result, enums


def read_flags(folder):
    """{class or struct: names of the properties with SaveGame}, without the letter in front of the class."""
    flags = {}
    start = re.compile(r"^\s*(?:class|struct)\s+(?:\w+_API\s+)?([A-Z]\w+)(?:\s+final)?\s*(?::[^;{]*)?\{|UPROPERTY\s*\(", re.M)
    for file in Path(folder).rglob("*.h"):
        text = file.read_text("utf-8", "replace")
        text = re.sub(r"//[^\n]*", "", re.sub(r"/\*.*?\*/", "", text, flags=re.S))
        owner = None
        for match in start.finditer(text):
            if match[1]:
                owner = match[1][1:]
                continue
            end, depth = match.end(), 1
            while depth:
                depth += {"(": 1, ")": -1}.get(text[end], 0)
                end += 1
            declared = re.split(r"[=;{:](?!:)", text[end:text.index(";", end) + 1].replace("::", ".."))[0]
            name = re.search(r"(\w+)\s*(?:\[[^\]]*\])?\s*$", declared)
            if name and re.search(r"\bSaveGame\b", text[match.end():end]):
                flags.setdefault(owner, set()).add(name[1].lower())
    return flags


def class_path(ref):
    return ref["ObjectPath"].rsplit(".", 1)[0] + "." + ref["ObjectName"].split("'")[1] if ref and "'" in ref["ObjectName"] else None


def read_parts(dump):
    """{part: (C++ class, {component: class})}"""
    builds = {}
    for line in open(dump, encoding="utf-8"):
        package = json.loads(line)
        made = next((e for e in package["exports"] if e["Type"] == "BlueprintGeneratedClass"), None)
        if not made or not PARTS.match(package["path"].rsplit("/", 1)[-1]):
            continue
        components = {
            e["Name"].removesuffix(ADDED): [e["Type"], e["Name"].endswith(ADDED)]
            for e in package["exports"] if SAVED_COMPONENTS.fullmatch(e["Type"])
        }
        builds[made["Package"] + "." + made["Name"]] = (made.get("Super") or made["SuperStruct"], components)

    def whole(path):
        parent, components = builds[path]
        above = class_path(parent)
        if above not in builds:
            return parent["ObjectName"].split("'")[1], components
        native, more = whole(above)
        own = {name.lower() for name in components}
        return native, components | {name: kind for name, kind in more.items() if name.lower() not in own}

    return {path: whole(path) for path in sorted(builds)}


def read_defaults(file):
    """{class: {property: number}}"""
    defaults = {}
    for group in json.loads(Path(file).read_text("utf-16")):
        for entry in group["Classes"]:
            numbers = {k: float(v) for k, v in entry.items() if isinstance(v, str) and re.fullmatch(r"-?\d+(\.\d+)?", v)}
            defaults[entry["ClassName"]] = numbers
    return defaults


def main(dump, usmap, docs, headers, target):
    (known, all_enums), flags, parts, defaults = read_usmap(usmap), read_flags(headers), read_parts(dump), read_defaults(docs)
    # Not marked in the headers, but in every file that the game saved.
    known["FactoryCustomizationData"][1]["PaintFinishDesc"] = ["Object"]
    flags["FactoryCustomizationData"].add("paintfinishdesc")
    flags.setdefault("FGBuildable", set()).add("builtby")
    classes, structs, enums = {}, {}, {}

    def add_type(kind):
        if kind[0] == "Enum":
            enums[kind[1]] = all_enums[kind[1]]
        if kind[0] == "Struct" and kind[1] not in structs:
            name = kind[1]
            fields = {}
            structs[name] = {"from": ENGINE_STRUCTS.get(name, "/Script/FactoryGame"), "fields": fields}
            while name:
                parent, properties = known[name]
                for key, value in properties.items():
                    if kind[1] in ENGINE_STRUCTS or key.lower() in flags.get(name, ()):
                        fields[key] = value
                        add_type(value)
                name = parent
        for inner in kind[1:]:
            if isinstance(inner, list):
                add_type(inner)

    def add_class(name):
        saved = {}
        above = name
        while above:
            parent, properties = known[above]
            for key, kind in properties.items():
                if key.lower() in flags.get(above, ()):
                    saved[key] = kind
                    add_type(kind)
            above = parent
        classes[name] = saved

    for native, components in parts.values():
        for name in [native, *(kind for kind, _ in components.values())]:
            if name not in classes:
                add_class(name)

    result = {}
    for path, (native, components) in parts.items():
        if NO_SHARDS.fullmatch(native):
            components = {name: kind for name, kind in components.items() if name != "InventoryPotential"}
        own = defaults.get(path.rsplit(".", 1)[-1], {})
        saved = {key: value for key, value in own.items() if classes[native].get(key, [""])[0] in ("Float", "Int", "Byte")}
        result[path] = {"native": native, **({"components": components} if components else {}), **({"defaults": saved} if saved else {})}

    def rows(entries):
        return "{\n" + ",\n".join(json.dumps(k) + ":" + json.dumps(v, separators=(",", ":")) for k, v in entries.items()) + "\n}"

    text = '{"parts":' + rows(result) + ',\n"classes":' + rows(dict(sorted(classes.items()))) + ',\n"structs":' + rows(dict(sorted(structs.items()))) + ',\n"enums":' + rows(dict(sorted(enums.items()))) + "}\n"
    Path(target).write_text(text, "utf-8")
    print(len(result), "parts,", len(classes), "classes,", len(structs), "structs")


main(*sys.argv[1:])
