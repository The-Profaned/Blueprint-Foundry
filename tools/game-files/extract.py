"""Builds src/rules/placement.json and the attachments.json beside it from the public SatisfactoryModLoader repository.

git clone --depth 1 https://github.com/satisfactorymodding/SatisfactoryModLoader
python3 tools/game-files/extract.py SatisfactoryModLoader src/rules/placement.json
"""
import json
import math
import os
import sys

from uasset import Pkg

ROOT = os.path.join(sys.argv[1], 'Content', 'FactoryGame')
CONNECTIONS = {
    'FGFactoryConnectionComponent': 'belt',
    'FGPipeConnectionComponent': 'pipe',
    'FGPipeConnectionFactory': 'pipe',
    'FGPipeConnectionComponentHyper': 'hyper',
    'FGPowerConnectionComponent': 'power',
    'FGRailroadTrackConnectionComponent': 'rail',
}
# Overrides in game version 1.2.5.3 that the public copy of the files lacks.
WIRES = {'PowerPoleMk2': 7, 'PowerPoleMk3': 10, 'PowerPoleWall_Mk2': 7, 'PowerPoleWall_Mk3': 10,
         'PowerPoleWallDouble_Mk2': 7, 'PowerPoleWallDouble_Mk3': 10}
PLACES = {('PowerPoleMk2', 'PowerConnection'): ([0, 0, 760], [0, 0, 0, 1]),
          ('PowerPoleMk3', 'PowerConnection'): ([0, 0, 885], [0, 0, 0, 1]),
          ('HypertubeTJunction', 'Connection2'): ([-116.132, 201.097, 0], [0, 0, 0.866025, 0.5])}
# Values set in C++, from the constructors in Source/FactoryGame/Private.
SIZE_DEFAULTS = {
    'FGBuildableFoundationLightweight': {'mWidth': 800, 'mDepth': 800},
    'FGBuildableRampLightweight': {'mWidth': 800, 'mDepth': 800},
    'FGBuildableFoundation': {'mWidth': 800, 'mDepth': 800},
    'FGBuildableWalkway': {'mSize': 200},
    'FGBuildableWalkwayLightweight': {'mSize': 200},
    'FGBuildablePoleStackable': {'mStackHeight': 200},
}
SIZES = ('mWidth', 'mDepth', 'mHeight', 'mElevation', 'mSize', 'mStackHeight', 'mAngularDepth', 'mMaxLength')
HOLOGRAM = {
    'mRotationStep': 'rotationStep',
    'mUseGradualFoundationRotations': 'gradual',
    'mGridSnapSize': 'grid',
    'mAllowEdgePlacementInDesignerEvenOnIntersect': 'edge',
    'mPlacementRequirements': 'mustSnap',
    'mRequireSnapToPlatform': 'mustSnap',
    'mCanSnapToFoundationFloor': 'onFloor',
    'mCanSnapToFoundationSide': 'onFoundationSide',
    'mCanSnapToFoundationCeiling': 'onCeiling',
    'mCanSnapToWalls': 'onWalls',
    'mMountingType': 'onWalls',
    'mFoundationSnappingInset': 'inset',
    'mWallSnapOffset': 'wallOffset',
    'mSnapAxis': 'facing',
    'mBeamSnappingMode': 'onBeams',
    'mPillarSnappingMode': 'onPillars',
    'mAttachmentPointSnapDistanceThreshold': 'attachReach',
}

# Buildables whose hologram isn't named in their own file.
HOLOGRAM_OF = {'FGBuildableFoundationLightweight': 'FGFoundationHologram', 'FGBuildableWallLightweight': 'FGWallHologram',
               'FGBuildableStair': 'FGStairHologram', 'FGBuildableSignSupport': 'FGSignPoleHologram'}
POLES = ('FGPoleHologram', 'FGConveyorPoleHologram', 'FGPipelinePoleHologram', 'FGSignPoleHologram')
CROSSES_EDGE = ('FGBeamHologram', 'FGWalkwayHologram', 'FGConveyorBeltHologram', 'FGWallHologram', 'FGFenceHologram',
                'FGPillarHologram', 'FGFoundationHologram', 'FGRampHologram', *POLES)
GRADUAL = ('FGFloodlightHologram', 'FGPipelineJunctionHologram', 'FGStandaloneSignHologram', 'FGPowerSwitchHologram', *POLES)


def hologram_defaults(name):
    return {
        **({'edge': True} if name in CROSSES_EDGE else {}),
        **({'gradual': True} if name in GRADUAL else {}),
        **({'rotationStep': 15} if name == 'FGFenceHologram' else {}),
        **({'wallOffset': [50, 0, 0], 'onBeams': 'AllSides', 'onPillars': 'AllSides', 'attachReach': 10000}
           if name == 'FGStandaloneSignHologram' else {}),
        **({'facing': 'z'} if name == 'FGGenericBuildableHologram' else {}),
        **({'onWalls': True} if name in ('FGWallAttachmentHologram', 'FGPowerPoleWallHologram') else {}),
    }


SPECIAL = {
    'mPlacementRequirements': lambda value: 'MustSnap' in value,
    'mMountingType': lambda value: value.endswith('Wall'),
    'mSnapAxis': lambda value: value[-1].lower(),
    'mBeamSnappingMode': lambda value: value.split('_')[-1],
    'mPillarSnappingMode': lambda value: value.split('_')[-1],
}


def quat(rotator):
    p, y, r = (math.radians(v) / 2 for v in rotator)
    sp, cp, sy, cy, sr, cr = math.sin(p), math.cos(p), math.sin(y), math.cos(y), math.sin(r), math.cos(r)
    return [cr * sp * sy - sr * cp * cy, -cr * sp * cy - sr * cp * sy, cr * cp * sy - sr * sp * cy, cr * cp * cy + sr * sp * sy]


def multiply(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz]


def turn(q, v):
    x, y, z, _ = multiply(multiply(q, [*v, 0]), [-q[0], -q[1], -q[2], q[3]])
    return [x, y, z]


def clean(values, digits):
    return [round(v, digits) + 0.0 for v in values]


def read_classes():
    classes = {}
    for folder, _, files in os.walk(ROOT):
        for file in files:
            if not file.endswith('.uasset') or not file.startswith(('Build_', 'BUILD_', 'Holo_', 'Buildable_', 'BP_', 'Deco_', 'APT_')):
                continue
            path = os.path.join(folder, file)
            package = Pkg(path)
            exports = package.dump()
            cls = next((e for e in exports if e['cls'] == 'BlueprintGeneratedClass'), None)
            if not cls:
                continue
            defaults = next((e['props'] for e in exports if e['name'] == 'Default__' + cls['name']), {})
            classes[cls['name']] = {
                'parent': cls['sup'],
                'path': f"/Game/FactoryGame{path[len(ROOT):-7]}.{cls['name']}",
                'defaults': defaults,
                'components': {e['name'].removesuffix('_GEN_VARIABLE'): e for e in exports if e['name'].endswith('_GEN_VARIABLE')},
                # Made in C++, with only their position set here.
                'native': {e['name']: e for e in exports if e['cls'] in CONNECTIONS and not e['name'].endswith('_GEN_VARIABLE')},
                'nodes': {e['name']: e['props'] for e in exports if e['cls'] == 'SCS_Node'},
            }
    return classes


def chain(classes, name):
    """The class and its parents, oldest first, and the C++ class they come from."""
    found = []
    while name in classes:
        found.insert(0, classes[name])
        name = classes[name]['parent']
    return name, found


def placed_components(line):
    """Every component with its position relative to the part, following the parents it hangs from."""
    parent, own = {}, {}
    for cls in line:
        own.update(cls['native'])
        # A child can move or change the components it inherits.
        for name, component in cls['components'].items():
            if name in own:
                own[name] = {**component, 'props': {**own[name]['props'], **component['props']}}
        for node in cls['nodes'].values():
            name = node.get('InternalVariableName')
            component = cls['components'].get(str(node.get('ComponentTemplate')).removesuffix('_GEN_VARIABLE'))
            if component:
                own[name] = component
            if node.get('ParentComponentOrVariableName'):
                parent.setdefault(name, node['ParentComponentOrVariableName'])
            for child in node.get('ChildNodes', []):
                parent[cls['nodes'][child]['InternalVariableName']] = name

    def place(name):
        if name not in own:
            return [0, 0, 0], [0, 0, 0, 1]
        props = own[name]['props']
        position = props.get('RelativeLocation', [0, 0, 0])
        rotation = quat(props.get('RelativeRotation', [0, 0, 0]))
        base, facing = place(parent.get(name))
        return [a + b for a, b in zip(base, turn(facing, position))], multiply(facing, rotation)

    return {name: (component, *place(name)) for name, component in own.items()}


def clearance(boxes):
    result = []
    for box in boxes:
        limits, place = box['ClearanceBox'], box['RelativeTransform']
        result.append({
            'type': {'CT_Default': 'default', 'CT_Soft': 'soft'}.get(box['Type'].split('::')[1], 'blockEverything'),
            # A few boxes are stored inside out.
            'min': [min(a, b) for a, b in zip(limits['min'], limits['max'])],
            'max': [max(a, b) for a, b in zip(limits['min'], limits['max'])],
            'at': clean(place['Translation'], 3),
            'rotation': clean(place['Rotation'], 6),
            'scale': clean(place['Scale3D'], 4),
            **({'excludeForSnapping': True} if box.get('ExcludeForSnapping') else {}),
            **({'softOverlap': 'SCOR_IgnoreBothSoft'} if 'IgnoreBothSoft' in box.get('SoftClearanceResponse', '') else {}),
        })
    return result


def attachment_type(classes, name):
    """What an attachment point fits besides its own type. Signs go by which edge and how big."""
    native, line = chain(classes, name)
    defaults = {key: value for cls in line for key, value in cls['defaults'].items()}
    result = {}
    if defaults.get('mAllowedAttachmentPointSnapTypes'):
        result['with'] = [kind.removesuffix('_C') for kind in defaults['mAllowedAttachmentPointSnapTypes']]
    if native == 'FGSignAttachmentPoint':
        result['sign'] = defaults.get('mSignSnapType', 'ESAPST_Center').split('_')[-1]
        if 'mMaxSignSize' in defaults:
            result['max'] = defaults['mMaxSignSize']
    return result


def attachments(classes, decorator):
    points = []
    for name, (component, position, rotation) in sorted(placed_components(chain(classes, decorator)[1]).items()):
        if component['cls'] != 'FGAttachmentPointComponent' or 'mType' not in component['props']:
            continue
        usage = component['props'].get('mUsage', '').split('_')[-1]
        points.append({
            'type': component['props']['mType'].removesuffix('_C'),
            # Some only take other parts, and some only join this part to others.
            **({'only': {'BuildableOnly': 'host', 'HologramOnly': 'own'}[usage]} if usage in ('BuildableOnly', 'HologramOnly') else {}),
            'at': clean(position, 2), 'rotation': clean(rotation, 6),
        })
    return points


def main():
    classes = read_classes()
    parts, attached = {}, {}
    for name in sorted(classes):
        if not name.startswith('Build_') or 'Cheat' in name or 'Tetromino' in name:
            continue
        native, line = chain(classes, name)
        defaults = {key: value for cls in line for key, value in cls['defaults'].items()}
        part = {'native': native}

        hologram = defaults.get('mHologramClass')
        if not hologram and native in HOLOGRAM_OF:
            part['hologram'] = HOLOGRAM_OF[native]
            part.update(hologram_defaults(part['hologram']))
        if hologram:
            holo_native, holo_line = chain(classes, hologram)
            settings = {key: value for cls in holo_line for key, value in cls['defaults'].items()}
            part['hologram'] = holo_native
            part.update(hologram_defaults(holo_native))
            for key, short in HOLOGRAM.items():
                if key in settings:
                    part[short] = SPECIAL[key](settings[key]) if key in SPECIAL else settings[key]
            # The wall floodlight has no flag for this, but the game's own description says it.
            if 'Wall' in settings.get('mMountingType', ''):
                part['onFoundationSide'] = True

        sizes = {**SIZE_DEFAULTS.get(native, {}), **{key: defaults[key] for key in SIZES if key in defaults}}
        if sizes:
            part['size'] = {key[1].lower() + key[2:]: value for key, value in sizes.items()}
        if defaults.get('mDisableSnapOn'):
            part['noSnapOn'] = sorted(side.lower() for side, off in defaults['mDisableSnapOn'].items() if off)
        if defaults.get('mDisableAttachmentSnapOn'):
            part['noFittingsOn'] = sorted(side.lower() for side, off in defaults['mDisableAttachmentSnapOn'].items() if off)
        if 'mClearanceData' in defaults:
            part['clearance'] = clearance(defaults['mClearanceData'])

        points = []
        for own_name, (component, position, rotation) in sorted(placed_components(line).items()):
            kind = CONNECTIONS.get(component['cls'])
            props = component['props']
            direction = str(props.get('mDirection', props.get('mPipeConnectionType', '')))
            if not kind or 'SNAP_ONLY' in direction or props.get('mIsHiddenConnection'):
                continue
            position, rotation = PLACES.get((name[6:-2], own_name), (position, rotation))
            point = {
                'name': own_name, 'kind': kind,
                'direction': 'output' if 'OUTPUT' in direction or 'PRODUCER' in direction else 'any' if kind in ('power', 'hyper', 'rail') or 'ANY' in direction else 'input',
                'at': clean(position, 2), 'rotation': clean(rotation, 6),
            }
            if kind == 'pipe' and 'PRODUCER' not in direction and 'CONSUMER' not in direction:
                point['direction'] = 'any'
            if kind == 'power':
                extra = 1 if props.get('mAllowDaisyChaining') else 0
                point['maxWires'] = WIRES.get(name[6:-2], props.get('mMaxNumConnectionLinks', 1) + extra)
                if 'PowerTower' in str(props.get('mPowerConnectionType')):
                    point['tower'] = True
            # For the ones made in C++, the file doesn't tell.
            if kind == 'belt' and not direction and not component['name'].endswith('_GEN_VARIABLE'):
                point['direction'] = 'any'
            points.append(point)
        if points:
            part['connections'] = points
        parts[classes[name]['path']] = part
        points = attachments(classes, defaults['mDecoratorClass']) if 'mDecoratorClass' in defaults else []
        if points:
            attached[classes[name]['path']] = points

    with open(sys.argv[2], 'w') as file:
        lines = [f'{json.dumps(path)}: {json.dumps(part, separators=(",", ":"))}' for path, part in parts.items()]
        file.write('{\n' + ',\n'.join(lines) + '\n}\n')
    kinds = sorted({point['type'] for points in attached.values() for point in points})
    with open(os.path.join(os.path.dirname(sys.argv[2]), 'attachments.json'), 'w') as file:
        types = [f'{json.dumps(kind)}: {json.dumps(attachment_type(classes, kind + "_C"))}' for kind in kinds]
        lines = [f'{json.dumps(path)}: {json.dumps(points, separators=(",", ":"))}' for path, points in attached.items()]
        file.write('{"types": {\n' + ',\n'.join(types) + '\n},\n"parts": {\n' + ',\n'.join(lines) + '\n}}\n')
    print(len(parts), 'parts,', len(attached), 'with attachment points')


main()
