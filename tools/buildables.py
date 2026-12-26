"""Writes src/blueprint/buildables.json from the game data dump.

Usage: python3 -I tools/buildables.py <dump.jsonl> <src/blueprint/buildables.json>

The dump has one line per game package: {"path": ..., "exports": [...]}.
"""
import json
import re
import sys

SAVED_COMPONENTS = re.compile(
    r"FG(Factory|Pipe|Power|RailroadTrack)Connection(Component|Factory|ComponentHyper)|FGTrainPlatformConnection"
    r"|FGInventoryComponent|FGPowerInfoComponent|FGFactoryLegsComponent"
)
# Added in the game's editor, or created by the class itself.
ADDED, BUILT_IN = 2097152, 262152
SUFFIX = "_GEN_VARIABLE"
# Recipes stored outside the Recipes folder, so the dump leaves them out.
EXTRA_RECIPES = {
    "/Game/FactoryGame/Buildable/Factory/PipeHyperStart/Desc_PipeHyperStart.Desc_PipeHyperStart_C":
        "/Game/FactoryGame/Recipe_PipeHyperStart.Recipe_PipeHyperStart_C",
}
# Classes whose saved shape depends on where the player drew them.
DRAWN = re.compile(r"FGBuildable(ConveyorBelt|ConveyorLift|Pipeline|PipeHyper|RailroadTrack|Wire|PowerLine)$|FGVehiclePathSegment")
# These have it in the class data, but version 1.2 saves none.
NO_SHARDS = re.compile(r"FGBuildable(RailroadStation|TrainPlatform(Cargo|Empty)|PipelinePump)")


def class_path(ref):
    """{"ObjectName": "BlueprintGeneratedClass'X_C'", "ObjectPath": "/Game/X.0"} -> /Game/X.X_C"""
    if not ref or "'" not in ref["ObjectName"]:
        return None
    return ref["ObjectPath"].rsplit(".", 1)[0] + "." + ref["ObjectName"].split("'")[1]


def direction(name, properties):
    """"in" or "out" for a belt or pipe connection."""
    kind = str(properties.get("mPipeConnectionType") or properties.get("mDirection") or name).lower()
    return "in" if "consumer" in kind or "input" in kind else "out" if "producer" in kind or "output" in kind else None


def main(source, target):
    builds, builds_of_desc, recipes, groups = {}, {}, dict(EXTRA_RECIPES), {}
    for line in open(source, encoding="utf-8"):
        package = json.loads(line)
        exports = package["exports"]
        generated = next((e for e in exports if e["Type"] == "BlueprintGeneratedClass"), None)
        if not generated:
            continue
        path = generated["Package"] + "." + generated["Name"]
        defaults = next((e.get("Properties", {}) for e in exports if e["Name"] == "Default__" + generated["Name"]), {})
        file = package["path"].rsplit("/", 1)[-1]
        for row in defaults.get("mSwatchGroupDatum", []):
            groups[row["SwatchGroup"]["ObjectName"]] = class_path(row["Swatch"])
        if file.lower().startswith("build_"):
            components = []
            for export in exports:
                if not SAVED_COMPONENTS.fullmatch(export["Type"]):
                    continue
                added = export["Name"].endswith(SUFFIX)
                name = export["Name"].removesuffix(SUFFIX)
                # Saved files spell this one with a small p.
                name = "powerInfo" if name == "PowerInfo" else name
                values = export.get("Properties") or {}
                flow = direction(name, values)
                # foot_04 is saved as 4.
                feet = [int(socket.rsplit("_", 1)[1]) for socket in values.get("mLegSocketNames", [])]
                components.append([name, export["Type"], ADDED if added else BUILT_IN, flow, feet])
            builds[path] = (generated.get("Super") or generated["SuperStruct"], defaults, components)
        elif defaults.get("mBuildableClass"):
            builds_of_desc[path] = class_path(defaults["mBuildableClass"])
        elif file.startswith("Recipe_"):
            for product in defaults.get("mProduct", []):
                if product["ItemClass"]:
                    recipes.setdefault(class_path(product["ItemClass"]), path)

    # A class made from another one in the game's editor lists only what it changes.
    def inherit(path):
        parent, defaults, components = builds[path]
        parent_path = class_path(parent)
        if parent_path not in builds:
            return parent["ObjectName"].split("'")[1], defaults, components
        native, more_defaults, more_components = inherit(parent_path)
        own = {component[0].lower() for component in components}
        inherited = [component for component in more_components if component[0].lower() not in own]
        return native, more_defaults | defaults, components + inherited

    recipe_of = {build: recipes[desc] for desc, build in builds_of_desc.items() if desc in recipes}
    result = {}
    for path in sorted(builds):
        native, defaults, components = inherit(path)
        if path not in recipe_of or DRAWN.search(native):
            continue
        entry = {"native": native, "recipe": recipe_of[path]}
        if NO_SHARDS.fullmatch(native):
            components = [component for component in components if component[0] != "InventoryPotential"]
        if native == "FGBuildableTrainPlatformCargo":
            # Saved files spell this one with a small i.
            components = [["inventory" if name == "Inventory" else name, *rest] for name, *rest in components]
        if components:
            entry["components"] = [component[:3] for component in components]
        feet = [foot for component in components for foot in component[4]]
        if feet:
            entry["feet"] = feet
        if native.startswith("FGBuildableManufacturer"):
            flows = [flow for _, kind, _, flow, _ in components if kind in ("FGFactoryConnectionComponent", "FGPipeConnectionFactory")]
            if None in flows:
                raise SystemExit(f"{path}: a connection without a direction")
            entry["inputs"], entry["outputs"] = flows.count("in"), flows.count("out")
        swatch = class_path(defaults.get("mDefaultSwatchCustomizationOverride"))
        if not swatch and defaults.get("mSwatchGroup"):
            swatch = groups[defaults["mSwatchGroup"]["ObjectName"]]
        # The dump leaves out what a class has by itself. Orange roofs name the standard group, so ramps don't have that one.
        elif not swatch and native in ("FGBuildableFoundationLightweight", "FGBuildableRampLightweight"):
            swatch = groups["Class'FGSwatchGroup_FicsitFoundation'"]
        if swatch and not swatch.endswith(".SwatchDesc_Slot0_C"):
            entry["swatch"] = swatch
        for key, name in (("mColorSlot", "colorSlot"), ("mProductionShardSlotSize", "boostSlotSize")):
            if key in defaults:
                entry[name] = defaults[key]
        if defaults.get("mCanChangeProductionBoost") is False:
            entry["noBoost"] = True
        result[path] = entry
    with open(target, "w", encoding="utf-8") as out:
        rows = (json.dumps(k) + ": " + json.dumps(v, separators=(",", ":")) for k, v in result.items())
        out.write("{\n" + ",\n".join(rows) + "\n}\n")
    print(len(builds), "build classes,", len(result), "written; no recipe:", [p.split(".")[-1] for p in builds if p not in recipe_of])


main(*sys.argv[1:])
