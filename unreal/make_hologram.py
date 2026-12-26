"""Makes Content/Hologram.uasset, the material of holograms and of parts about to be dismantled.
Run: UnrealEditor-Cmd BlueprintDesigner.uproject -EnablePlugins=PythonScriptPlugin -AllowCommandletRendering -run=pythonscript -script=<this file>"""
import unreal

assets, edit = unreal.EditorAssetLibrary, unreal.MaterialEditingLibrary
if assets.does_asset_exist("/Game/Hologram"):
    assets.delete_asset("/Game/Hologram")
material = unreal.AssetToolsHelpers.get_asset_tools().create_asset("Hologram", "/Game", unreal.Material, unreal.MaterialFactoryNew())
material.set_editor_property("blend_mode", unreal.BlendMode.BLEND_MASKED)
material.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_UNLIT)
material.set_editor_property("two_sided", True)
# Belts and pipes are spline meshes, and placed parts are drawn as instances.
material.set_editor_property("used_with_spline_meshes", True)
material.set_editor_property("used_with_instanced_static_meshes", True)


def node(kind, x, y, **values):
    made = edit.create_material_expression(material, kind, x, y)
    for name, value in values.items():
        made.set_editor_property(name, value)
    return made


color = node(unreal.MaterialExpressionVectorParameter, -700, 0, parameter_name="Color", default_value=unreal.LinearColor(0, 0.653, 1, 1))
# Like the game's: brighter where the surface turns away, and see-through by leaving out pixels.
edges = node(unreal.MaterialExpressionFresnel, -700, 250, exponent=8.0, base_reflect_fraction=0.025)
glow = node(unreal.MaterialExpressionLinearInterpolate, -450, 150, const_a=0.4, const_b=1.5)
edit.connect_material_expressions(edges, "", glow, "Alpha")
light = node(unreal.MaterialExpressionMultiply, -250, 0)
edit.connect_material_expressions(color, "", light, "A")
edit.connect_material_expressions(glow, "", light, "B")
edit.connect_material_property(light, "", unreal.MaterialProperty.MP_EMISSIVE_COLOR)
solid = node(unreal.MaterialExpressionLinearInterpolate, -450, 350, const_a=0.5, const_b=1.0)
edit.connect_material_expressions(edges, "", solid, "Alpha")
dither = node(unreal.MaterialExpressionMaterialFunctionCall, -250, 350,
              material_function=unreal.load_asset("/Engine/Functions/Engine_MaterialFunctions02/Utility/DitherTemporalAA"))
edit.connect_material_expressions(solid, "", dither, "Alpha Threshold")
edit.connect_material_property(dither, "", unreal.MaterialProperty.MP_OPACITY_MASK)

edit.recompile_material(material)
assets.save_loaded_asset(material)
