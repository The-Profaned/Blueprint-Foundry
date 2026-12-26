"""Makes the designer's own materials in Content/Materials from the .hlsl files next to this one.

Run it after changing one of them, with `node unreal/materials.mjs`. The game's own shaders aren't used:
these read the same textures and paint numbers. They hold no picture from the game.
"""
import os
import unreal as u

HERE = os.path.dirname(os.path.abspath(__file__))
FOLDER = '/Game/Materials'
lib = u.MaterialEditingLibrary
WHITE = '/Engine/EngineResources/WhiteSquareTexture'
FLAT = '/Engine/EngineMaterials/FlatNormal'
ARRAY = '/Engine/EngineMaterials/WeightMapArrayPlaceholderTexture'

# What a master reads. Numbers and colors are parameters by the same name, set from the game's material.
SURFACE = ['UV', 'Albedo', 'Masks', 'Areas', 'Bumps', 'ShadePower=1', 'ShadeAmount=1',
           'Primary', 'Secondary', 'Power', 'Finish']
BAKED = SURFACE + ['GlowAmount=0', 'GlowFloor=0', 'PaintMode=0', 'Tint=1', 'NeedsPower=0', 'Screen:0,0,0', 'ScreenMasks=0', 'Wash:1,1,1', 'OwnPaint:0,0,0', 'Bias:0.25,0.5,0', 'Mirror:0,0,0',
                   'RoughRange:0,1,1', 'GlowColor:1,1,1', 'Travel:0,0,0', 'Pulse:0,0,0', 'PaintedGlow=0', 'Seconds']
LIT = {'': 'BASE_COLOR', 'Metallic': 'METALLIC', 'Roughness': 'ROUGHNESS', 'Normal:3': 'NORMAL',
       'Shade': 'AMBIENT_OCCLUSION', 'Glow:3': 'EMISSIVE_COLOR'}
GLASS = ['UV', 'Masks', 'Bumps', 'Place', 'Waves=0', 'Metal=0', 'Facing', 'Eye', 'Power', 'NeedsPower=0', 'Tint:1,1,1', 'DirtScale=1', 'DirtAmount=0', 'RoughPower=6', 'RoughAmount=2',
         'OpacityRange:0.2,0.4,0']
SEEN_THROUGH = {'': 'BASE_COLOR', 'Metallic': 'METALLIC', 'Roughness': 'ROUGHNESS', 'Normal:3': 'NORMAL', 'Opacity': 'OPACITY'}
# A part that is being built or dismantled. What BuildEffect.cpp tells it is where the paint of a finished part is.
EFFECT = ['Where', 'Begin', 'Sweep', 'Times', 'Seconds', 'Facing', 'Eye', 'Strength=4']
SWEPT = {'': 'BASE_COLOR', 'Metallic': 'METALLIC', 'Roughness': 'ROUGHNESS', 'Glow:3': 'EMISSIVE_COLOR', 'Opacity': 'OPACITY_MASK'}
# What moves a surface, and what that reads.
MOVES = ('move', ['Place', 'Red', 'Seconds', 'Spin:0,0,0', 'Flutter=0'])

MASTERS = {
    'M_Baked': dict(code='baked', reads=BAKED, gives=LIT),
    'M_BakedMasked': dict(code='baked', reads=BAKED, gives={**LIT, 'Opacity': 'OPACITY_MASK'}, blend='MASKED', two_sided=True),
    'M_BakedBelt': dict(code='baked', reads=BAKED, gives=LIT, runs=True),
    'M_BakedMoving': dict(code='baked', reads=BAKED, gives=LIT, way=MOVES),
    'M_BakedMaskedMoving': dict(code='baked', reads=BAKED, gives={**LIT, 'Opacity': 'OPACITY_MASK'}, blend='MASKED', two_sided=True, way=MOVES),
    'M_Lights': dict(code='lights', reads=['UV', 'State', 'Masks', 'Bumps', 'GlowColor:1,1,1', 'GlowAmount=0'],
                     gives={'': 'BASE_COLOR', 'Metallic': 'METALLIC', 'Roughness': 'ROUGHNESS', 'Normal:3': 'NORMAL', 'Glow:3': 'EMISSIVE_COLOR', 'Opacity': 'OPACITY_MASK'},
                     blend='MASKED', two_sided=True, way=('sway', ['UV', 'State', 'Seconds', 'Swing=0', 'SwingSpeed=0'])),
    'M_BakedBeam': dict(code='baked', reads=['UV:Along'] + BAKED[1:], gives=LIT),
    'M_Door': dict(code='baked', reads=['GlowColor:Locked' if each.startswith('GlowColor') else each for each in BAKED], gives=LIT,
                   way=('open', ['Marks', 'State']), runs=True),
    'M_Gate': dict(code='baked', reads=BAKED, gives=LIT, way=('gate', ['Place', 'Marks', 'State', 'Top=0', 'Length=0']), runs=True),
    'M_Arrow': dict(code='baked', reads=['GlowColor:Arrow' if each.startswith('GlowColor') else each for each in BAKED], gives=LIT),
    'M_Shutter': dict(code='baked', reads=['GlowColor:Far' if each.startswith('GlowColor') else each for each in BAKED], gives=LIT,
                      way=('shutter', ['Arm', 'Marks', 'Far'])),
    'M_Gauge': dict(code='gauge', reads=['UV', 'Albedo', 'Masks', 'State', 'NeedleColor:0.049,0.051,0.052', 'LimitColor:0.905,0.051,0.074', 'Rim=0.424'],
                    gives={'': 'BASE_COLOR', 'Metallic': 'METALLIC', 'Roughness': 'ROUGHNESS'}),
    'M_Levels': dict(code='levels', reads=['UV', 'State'], gives={'': 'EMISSIVE_COLOR'}, shading='UNLIT'),
    'M_Research': dict(code='research', reads=['UV', 'Albedo'], gives={'': 'EMISSIVE_COLOR'}, shading='UNLIT'),
    'M_Poster': dict(code='poster', reads=['UV', 'Albedo', 'Masks', 'Areas', 'Bumps', 'Seconds'],
                     gives={'': 'BASE_COLOR', 'Metallic': 'METALLIC', 'Roughness': 'ROUGHNESS', 'Normal:3': 'NORMAL', 'Glow:3': 'EMISSIVE_COLOR'}, way=MOVES),
    'M_Furnace': dict(code='furnace', reads=['Place', 'Look', 'Albedo', 'Masks', 'GlowColor:0.98,0.09,0'],
                      gives={'': 'BASE_COLOR', 'Roughness': 'ROUGHNESS', 'Glow:3': 'EMISSIVE_COLOR'}, arrays=True),
    'M_Charge': dict(code='charge', reads=['UV', 'Albedo'], gives={'': 'BASE_COLOR', 'Glow:3': 'EMISSIVE_COLOR'}),
    'M_Hexagons': dict(code='hexagons', reads=['UV', 'Masks', 'Scale=1.5', 'Wash:0.047,0.048,0.047', 'GlowColor:0.14,0,0.677'],
                       gives={'': 'BASE_COLOR', 'Roughness': 'ROUGHNESS', 'Glow:3': 'EMISSIVE_COLOR'}),
    'M_Splitter': dict(code='splitter', reads=['UV', 'Albedo', 'Masks', 'Areas'],
                       gives={'': 'BASE_COLOR', 'Roughness': 'ROUGHNESS', 'Glow:3': 'EMISSIVE_COLOR'}),
    'M_BakedCoat': dict(code='baked', reads=BAKED, gives=LIT, shading='CLEAR_COAT', coat=(0.95, 0.15)),
    'M_Machine': dict(code='machine', reads=SURFACE + ['ShadeUV', 'Composite:0.524,0.559,0.609', 'Plastic:0.047,0.047,0.047',
                                                       'LampColor:0.98,0.898,0.556', 'LampAmount=5',
                                                       'HeatColor:1,0.3,0', 'HeatAmount=7.5', 'InputColor:1,0.49,0',
                                                       'OutputColor:0.011,1,0.665', 'SignAmount=5'], gives=LIT, arrays=True),
    'M_Glass': dict(code='glass', reads=GLASS, gives=SEEN_THROUGH, blend='TRANSLUCENT', two_sided=True),
    'M_GlassOneSided': dict(code='glass', reads=GLASS, gives=SEEN_THROUGH, blend='TRANSLUCENT'),
    'M_Fog': dict(code='fog', reads=['Depth', 'FadeOver=50', 'Tint:0,0,0'], gives={'': 'EMISSIVE_COLOR', 'Opacity': 'OPACITY'},
                  blend='TRANSLUCENT', shading='UNLIT'),
    'M_Strip': dict(code='strip', reads=['UV', 'Secondary', 'OpacityRange:0.1,0.2,0'], gives={'': 'EMISSIVE_COLOR', 'Opacity': 'OPACITY'},
                    blend='TRANSLUCENT', shading='UNLIT'),
    'M_Rays': dict(code='rays', reads=['UV'], gives={'': 'EMISSIVE_COLOR', 'Opacity': 'OPACITY'}, blend='ADDITIVE', shading='UNLIT', two_sided=True),
    'M_Beam': dict(code='beam', reads=['UV', 'Tint:1,1,1', 'Seconds'], gives={'': 'EMISSIVE_COLOR', 'Opacity': 'OPACITY'}, blend='ADDITIVE', shading='UNLIT', two_sided=True),
    'M_Tint': dict(code='tint', reads=['Tint:1,1,1', 'Cover=0.25'], gives={'': 'EMISSIVE_COLOR', 'Opacity': 'OPACITY'},
                   blend='TRANSLUCENT', shading='UNLIT'),
    'M_Build': dict(code='build', reads=EFFECT, gives={slot: to for slot, to in SWEPT.items() if slot != 'Metallic'}, blend='MASKED', two_sided=True, runs=True),
    'M_Dismantle': dict(code='dismantle', reads=EFFECT, gives=SWEPT, blend='MASKED', two_sided=True, runs=True),
    'M_Sparks': dict(code='sparks', reads=['UV', 'Arm', 'Begin', 'Times', 'Seconds', 'Strength=1'], gives={'': 'EMISSIVE_COLOR', 'Opacity': 'OPACITY'}, blend='ADDITIVE',
                     shading='UNLIT', two_sided=True, shared='spark', way=('fly', ['UV', 'Arm', 'Begin', 'Sweep', 'Times', 'Seconds', 'Where', 'Camera'])),
    'M_Clearance': dict(code='clearance', reads=['Place', 'Encroaches'], gives={'': 'EMISSIVE_COLOR', 'Opacity': 'OPACITY'}, blend='ADDITIVE',
                        shading='UNLIT', two_sided=True, through=True),
    'M_Sign': dict(code='sign', reads=['UV', 'Albedo', 'Wash:1,1,1', 'Strength=1', 'Gloss=0'],
                   gives={'': 'BASE_COLOR', 'Metallic': 'METALLIC', 'Roughness': 'ROUGHNESS', 'Glow:3': 'EMISSIVE_COLOR'}),
    'M_Ground': dict(code='ground', reads=['Where', 'Facing'], gives={'': 'BASE_COLOR', 'Roughness': 'ROUGHNESS', 'Normal:3': 'NORMAL'}, shared='land'),
    'M_Grass': dict(code='grass', reads=['UV', 'Where', 'Camera'], gives={'': 'BASE_COLOR', 'Roughness': 'ROUGHNESS', 'Normal:3': 'NORMAL', 'Opacity': 'OPACITY_MASK'},
                    blend='MASKED', two_sided=True, shared='land'),
    'M_Bumps': dict(code='bumps', reads=['UV', 'Bumps', 'Masks'], gives={'Normal:3': 'NORMAL', 'Opacity': 'OPACITY'},
                    blend='TRANSLUCENT', domain='DEFERRED_DECAL'),
}

# By eye, for white clouds with much blue between them.
CLOUDS = {'Cloud_GlobalCoverage': -0.12}


def read(name):
    with open(os.path.join(HERE, name + '.hlsl'), encoding='utf-8') as file:
        return file.read()


def node(material, kind, **values):
    made = lib.create_material_expression(material, getattr(u, 'MaterialExpression' + kind), -600, 0)
    for name, value in values.items():
        made.set_editor_property(name, value)
    return made


def join(source, output, target, field):
    if not lib.connect_material_expressions(source, output, target, field):
        raise RuntimeError(f'Could not join {source} {output} to {target} {field}')


def paint(material, name, first, width):
    """One of the game's own numbers per part: from the instance, or for a single mesh from its primitive data."""
    alone = node(material, 'VectorParameter', parameter_name=name + 'Alone', use_custom_primitive_data=True, primitive_data_index=first)
    if width == 1:
        made = node(material, 'PerInstanceCustomData', data_index=first)
        join(alone, 'R', made, 'DefaultValue')
    else:
        made = node(material, 'PerInstanceCustomData3Vector', data_index=first)
        join(alone, '', made, 'DefaultValue')
    return made, ''


def source(material, read_, arrays):
    if read_ in ('Primary', 'Secondary', 'Power', 'Finish', 'State'):
        return paint(material, read_, *{'Primary': (0, 3), 'Secondary': (3, 3), 'Power': (6, 1), 'Finish': (9, 3), 'State': (12, 3)}[read_])
    if read_ in ('Begin', 'Sweep', 'Times'):
        return paint(material, read_, {'Begin': 0, 'Sweep': 3, 'Times': 6}[read_], 3)
    if read_ == 'Where':
        return node(material, 'WorldPosition', world_position_shader_offset=u.WorldPositionIncludedOffsets.WPT_EXCLUDE_ALL_SHADER_OFFSETS), ''
    if read_ in ('GlowColor:Locked', 'GlowColor:Far'):  # a door has another one while it is locked, and a shutter while nobody is near
        color = node(material, 'LinearInterpolate')
        locked = node(material, 'PerInstanceCustomData', data_index=13) if read_ == 'GlowColor:Locked' else node(material, 'VertexInterpolator')
        if read_ == 'GlowColor:Far':
            join(*source(material, 'Far', arrays), locked, '')
        for each, field in (('GlowColor', 'A'), ('LockedColor', 'B')):
            join(node(material, 'VectorParameter', parameter_name=each), '', color, field)
        join(locked, '', color, 'Alpha')
        return color, ''
    if read_ == 'GlowColor:Arrow':
        return custom(material, 'Arrow', read('arrow'), ['Icons', 'Arm', 'Marks', 'State', 'SignColor:1,1,1']), ''
    if read_ in ('UV', 'ShadeUV'):
        return node(material, 'TextureCoordinate', coordinate_index=1 if read_ == 'ShadeUV' else 0), ''
    if read_ == 'UV:Along':  # repeats with the length of a beam, which is its mesh stretched along z, but not on its ends, which are red
        long = node(material, 'Transform', transform_source_type=u.MaterialVectorCoordTransformSource.TRANSFORMSOURCE_INSTANCE,
                    transform_type=u.MaterialVectorCoordTransform.TRANSFORM_WORLD)
        join(node(material, 'Constant3Vector', constant=u.LinearColor(0, 0, 1, 0)), '', long, '')
        along = custom(material, 'Along', 'return float3(UV.x, UV.y * (Red > 0.5 ? 1 : length(Long)), 0);', ['UV', 'Red', 'Long'], given={'Long': (long, '')})
        flat = node(material, 'ComponentMask', r=True, g=True, b=False, a=False)
        join(along, '', flat, '')
        return flat, ''
    if read_ in ('Albedo', 'Masks', 'Areas', 'Bumps', 'Icons'):
        array = arrays and read_ != 'Areas'
        kind = u.MaterialSamplerType.SAMPLERTYPE_NORMAL if read_ == 'Bumps' and not array else u.MaterialSamplerType.SAMPLERTYPE_COLOR
        picture = u.load_asset(ARRAY if array else FLAT if read_ == 'Bumps' else WHITE)
        if array:
            kind = u.MaterialSamplerType.SAMPLERTYPE_COLOR if picture.get_editor_property('srgb') else u.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR
        return node(material, 'TextureObjectParameter', parameter_name=read_, texture=picture, sampler_type=kind), ''
    if read_ == 'Facing':
        return node(material, 'VertexNormalWS'), ''
    if read_ == 'Seconds':
        return node(material, 'Time'), ''
    if read_ == 'Red':
        return node(material, 'VertexColor'), 'R'
    if read_ == 'Marks':
        return node(material, 'VertexColor'), ''
    if read_ == 'Place':
        return node(material, 'LocalPosition', included_offsets=u.PositionIncludedOffsets.EXCLUDE_OFFSETS), ''
    if read_ == 'Arm':
        return node(material, 'TextureCoordinate', coordinate_index=1), ''
    if read_ == 'Far':  # 0 within so many cm of the part, 1 past its fade
        middle = node(material, 'TransformPosition', transform_source_type=u.MaterialPositionTransformSource.TRANSFORMPOSSOURCE_INSTANCE,
                      transform_type=u.MaterialPositionTransformSource.TRANSFORMPOSSOURCE_WORLD)
        join(node(material, 'Constant3Vector'), '', middle, '')
        return custom(material, 'Far', read('far'), ['Middle', 'Camera', 'NearTo=1000', 'FadeOver=256'], given={'Middle': (middle, '')}), ''
    if read_ == 'Camera':
        return node(material, 'CameraPositionWS'), ''
    if read_ == 'Encroaches':
        return node(material, 'PerInstanceCustomData', data_index=0), ''
    if read_ == 'Eye':
        return node(material, 'CameraVectorWS'), ''
    if read_ == 'Look':  # toward the camera, along the part's own axes
        turned = node(material, 'Transform', transform_source_type=u.MaterialVectorCoordTransformSource.TRANSFORMSOURCE_WORLD,
                      transform_type=u.MaterialVectorCoordTransform.TRANSFORM_INSTANCE)
        join(node(material, 'CameraVectorWS'), '', turned, '')
        return turned, ''
    if read_ == 'Depth':
        near, far, gap = node(material, 'PixelDepth'), node(material, 'SceneDepth'), node(material, 'Subtract')
        join(far, '', gap, 'A')
        join(near, '', gap, 'B')
        return gap, ''
    if ':' in read_:
        name, numbers = read_.split(':')
        return node(material, 'VectorParameter', parameter_name=name, default_value=u.LinearColor(*map(float, numbers.split(',')), 1)), ''
    name, number = read_.split('=')
    return node(material, 'ScalarParameter', parameter_name=name, default_value=float(number)), ''


def custom(material, name, code, reads, more=(), arrays=False, given={}):
    """A node that runs code, joined to all that it reads. It gives a color or a direction, and more by name."""
    names = [read_.split('=')[0].split(':')[0] for read_ in reads]
    body = node(material, 'Custom', description=name, code=code, output_type=u.CustomMaterialOutputType.CMOT_FLOAT3)
    inputs = []
    for each in names:
        entry = u.CustomInput()
        entry.set_editor_property('input_name', each)
        inputs.append(entry)
    body.set_editor_property('inputs', inputs)
    outputs = []
    for each in more:
        entry = u.CustomOutput()
        entry.set_editor_property('output_name', each[0])
        entry.set_editor_property('output_type', getattr(u.CustomMaterialOutputType, f'CMOT_FLOAT{each[1]}'))
        outputs.append(entry)
    body.set_editor_property('additional_outputs', outputs)
    for each, wanted in zip(names, reads):
        join(*(given.get(wanted) or source(material, wanted, arrays)), body, each)
    return body


def make(name, code, reads, gives, blend='OPAQUE', shading='DEFAULT_LIT', domain='SURFACE', two_sided=False, arrays=False, coat=None, way=None, runs=False, through=False, shared='paint'):
    path = f'{FOLDER}/{name}'
    material = u.load_asset(path) if u.EditorAssetLibrary.does_asset_exist(path) else \
        u.AssetToolsHelpers.get_asset_tools().create_asset(name, FOLDER, u.Material, u.MaterialFactoryNew())
    lib.delete_all_material_expressions(material)
    material.set_editor_property('material_domain', getattr(u.MaterialDomain, 'MD_' + domain))
    material.set_editor_property('blend_mode', getattr(u.BlendMode, 'BLEND_' + blend))
    material.set_editor_property('shading_model', getattr(u.MaterialShadingModel, 'MSM_' + shading))
    material.set_editor_property('two_sided', two_sided)
    material.set_editor_property('disable_depth_test', through)
    # Without this, the picture is smoothed over time and a moving pattern smears.
    material.set_editor_property('has_pixel_animation', runs)
    if blend == 'TRANSLUCENT' and shading != 'UNLIT' and domain == 'SURFACE':
        material.set_editor_property('translucency_lighting_mode', u.TranslucencyLightingMode.TLM_SURFACE_PER_PIXEL_LIGHTING)
    lib.set_base_material_usage(material, u.MaterialUsage.MATUSAGE_INSTANCED_STATIC_MESHES, True)
    lib.set_base_material_usage(material, u.MaterialUsage.MATUSAGE_SPLINE_MESH, True)

    body = custom(material, name, read(shared) + read(code), reads, code_outputs(code), arrays)

    for output, slot in gives.items():
        if not lib.connect_material_property(body, output.split(':')[0] or ('return' if code_outputs(code) else ''), getattr(u.MaterialProperty, 'MP_' + slot)):
            raise RuntimeError(f'{name} has no {output}')
    if way:
        moved = custom(material, name + ' moves', (read(shared) if shared != 'paint' else '') + read(way[0]), way[1])
        turn = node(material, 'Transform', transform_source_type=u.MaterialVectorCoordTransformSource.TRANSFORMSOURCE_INSTANCE,
                    transform_type=u.MaterialVectorCoordTransform.TRANSFORM_WORLD)
        join(moved, '', turn, '')
        lib.connect_material_property(turn, '', u.MaterialProperty.MP_WORLD_POSITION_OFFSET)
    if coat:
        for number, slot in zip(coat, ('CUSTOM_DATA0', 'CUSTOM_DATA1')):
            lib.connect_material_property(node(material, 'Constant', r=number), '', getattr(u.MaterialProperty, 'MP_' + slot))
    u.EditorAssetLibrary.save_loaded_asset(material, False)
    u.log(f'Made {name}')


def clouds():
    """Unreal's own clouds with numbers of ours. That it is in our folder is what brings them into a packaged build."""
    path = f'{FOLDER}/MI_Clouds'
    made = u.load_asset(path) if u.EditorAssetLibrary.does_asset_exist(path) else \
        u.AssetToolsHelpers.get_asset_tools().create_asset('MI_Clouds', FOLDER, u.MaterialInstanceConstant, u.MaterialInstanceConstantFactoryNew())
    lib.set_material_instance_parent(made, u.load_asset('/Engine/EngineSky/VolumetricClouds/m_SimpleVolumetricCloud_Inst'))
    for name, number in CLOUDS.items():
        if not lib.set_material_instance_scalar_parameter_value(made, name, number):
            raise RuntimeError(f'The clouds have no {name}, only {lib.get_scalar_parameter_names(made)}')
    u.EditorAssetLibrary.save_loaded_asset(made, False)
    u.log(f'Made MI_Clouds, was {[(str(name), lib.get_material_instance_scalar_parameter_value(made, name)) for name in lib.get_scalar_parameter_names(made)]}')


def code_outputs(code):
    """Everything a .hlsl file gives besides the color it returns."""
    wide = {'Normal': 3, 'Glow': 3}
    return [(each, wide.get(each, 1)) for each in {
        'baked': ('Metallic', 'Roughness', 'Normal', 'Shade', 'Glow', 'Opacity'),
        'machine': ('Metallic', 'Roughness', 'Normal', 'Shade', 'Glow'),
        'glass': ('Metallic', 'Roughness', 'Normal', 'Opacity'),
        'lights': ('Metallic', 'Roughness', 'Normal', 'Glow', 'Opacity'),
        'gauge': ('Metallic', 'Roughness'),
        'ground': ('Roughness', 'Normal'),
        'grass': ('Roughness', 'Normal', 'Opacity'),
        'fog': ('Opacity',),
        'sign': ('Metallic', 'Roughness', 'Glow'),
        'tint': ('Opacity',),
        'beam': ('Opacity',),
        'strip': ('Opacity',),
        'rays': ('Opacity',),
        'sparks': ('Opacity',),
        'clearance': ('Opacity',),
        'build': ('Roughness', 'Glow', 'Opacity'),
        'dismantle': ('Metallic', 'Roughness', 'Glow', 'Opacity'),
        'levels': (),
        'research': (),
        'poster': ('Metallic', 'Roughness', 'Normal', 'Glow'),
        'furnace': ('Roughness', 'Glow'),
        'charge': ('Glow',),
        'hexagons': ('Roughness', 'Glow'),
        'splitter': ('Roughness', 'Glow'),
        'bumps': ('Normal', 'Opacity')}[code]]


for each, settings in MASTERS.items():
    make(each, **settings)
clouds()
