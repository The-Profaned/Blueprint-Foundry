// Exports Satisfactory's building models as they are, for the Unreal version of the designer: every triangle,
// UV set and vertex color, the textures in the game's own compressed form, and every material's settings.
// The game's folder is only read. Personal use only: the output is the game developer's art. Keep it on this PC.
//   parts <folder> [Build_name]...   export all parts, or only the named ones
//   gun <folder>                     export the build gun and the arm that holds it, with their moves
//   items <folder>                   export what parts cost, with its icons, to items.json
//   hits <folder>                    write what stops the player to survey.json
//   signs <folder>                   export what signs can show
//   dump <package>...                print a package as JSON
//   find <text>...                   list game files whose path contains any text
using System.Collections.Concurrent;
using System.Text;
using CUE4Parse.Compression;
using CUE4Parse.FileProvider;
using CUE4Parse.MappingsProvider.Usmap;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Assets.Exports.Engine;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Assets.Objects;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Objects.Engine;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.UE4.Objects.PhysicsEngine;
using CUE4Parse.UE4.Versions;
using CUE4Parse_Conversion.Animations;
using CUE4Parse_Conversion.Dto;
using CUE4Parse_Conversion.Options;
using CUE4Parse_Conversion.Textures;
using Newtonsoft.Json;

const string root = @"C:\SatisfactoryModels", paks = @"C:\Program Files (x86)\Steam\steamapps\common\Satisfactory\FactoryGame\Content\Paks";
await OodleHelper.InitializeAsync(root + @"\export\.data\oodle-data-shared.dll");
await ZlibHelper.InitializeAsync(root + @"\export\.data\zlib-ng2.dll");
var provider = new DefaultFileProvider(paks, SearchOption.TopDirectoryOnly, new VersionContainer(EGame.GAME_UE5_6))
    { MappingsContainer = new FileUsmapTypeMappingsProvider(root + @"\FactoryGame-fixed.usmap") };
provider.Initialize();
provider.Mount();
provider.PostMount();
var options = new ExportOptions(EMeshFormat.UEFormat, meshQuality: EMeshQuality.All, naniteMeshFormat: ENaniteMeshFormat.NaniteFirst, materialDepth: EMaterialDepth.AllLayersNoRef, socketFormat: ESocketFormat.None, exportMorphTargets: false);

var meshes = new ConcurrentDictionary<string, Lazy<MeshInfo?>>();
var materials = new ConcurrentDictionary<string, Lazy<MaterialInfo?>>();
var textures = new ConcurrentDictionary<string, Lazy<TextureInfo?>>();
var problems = new ConcurrentBag<string>();
var folder = "";

switch (args[0])
{
    case "angled": // which models a railing or fence has for a slope, as JSON
        Console.WriteLine(JsonConvert.SerializeObject(provider.Files.Values.Where(f => f.Extension == "uasset" && f.Name.StartsWith("Build_"))
            .SelectMany(f => provider.LoadPackage(f).GetExports().OfType<UBlueprintGeneratedClass>())
            .Select(b => (b, Angled: (Value<FPackageIndex[]>(b, "mAngledVariants") ?? []).Select(v => v.Load<UBlueprintGeneratedClass>()?.GetPathName()).ToArray()))
            .Where(x => x.Angled.Length > 0).OrderBy(x => x.b.Name).ToDictionary(x => x.b.GetPathName(), x => x.Angled), Formatting.Indented));
        break;
    case "find":
        foreach (var f in provider.Files.Keys.Where(k => args.Skip(1).Any(a => k.Contains(a, StringComparison.OrdinalIgnoreCase)))) Console.WriteLine(f);
        break;
    case "dump":
        foreach (var a in args.Skip(1)) Console.WriteLine(JsonConvert.SerializeObject(provider.LoadPackage(a).GetExports(), Formatting.Indented));
        break;
    case "pose": // a skeletal mesh and an animation: the bones that its first moment puts elsewhere than the resting pose
    {
        var skinned = provider.LoadPackage(args[1]).GetExports().OfType<USkinnedAsset>().First();
        var bones = new SkeletalMeshDto(skinned, options).Bones;
        var at = Posed(bones, provider.LoadPackage(args[2]).GetExports().OfType<UAnimSequence>().First());
        var rest = Posed(bones, null);
        for (var i = 0; i < bones.Length; i++)
            if ((at[i].Translation - rest[i].Translation).Size() > 1 || !at[i].Rotation.Equals(rest[i].Rotation, 0.01f) || !at[i].Scale3D.Equals(rest[i].Scale3D, 0.01f))
                Console.WriteLine($"{bones[i].Name} {rest[i].Translation} to {at[i].Translation} turn {rest[i].Rotation} to {at[i].Rotation} scale {at[i].Scale3D}");
        break;
    }
    case "raw":
        foreach (var a in args.Skip(1)) Console.WriteLine(Encoding.UTF8.GetString(provider.SaveAsset(a)));
        break;
    case "channels": // color, then red, green, blue and alpha as gray, side by side
        foreach (var a in args.Skip(1))
        {
            var texture = provider.LoadPackage(a).GetExports().OfType<UTexture>().First();
            var pictures = texture is UTexture2DArray array ? array.DecodeTextureArray(options)! : [texture.Decode(512, options)!];
            using var sheet = new SkiaSharp.SKBitmap(256 * 5, 256 * pictures.Length, SkiaSharp.SKColorType.Rgba8888, SkiaSharp.SKAlphaType.Opaque);
            for (var i = 0; i < pictures.Length; i++)
            {
                using var from = pictures[i].ToSkBitmap();
                for (var y = 0; y < 256; y++)
                    for (var x = 0; x < 256; x++)
                    {
                        var c = from.GetPixel(x * from.Width / 256, y * from.Height / 256);
                        sheet.SetPixel(x, y + 256 * i, new SkiaSharp.SKColor(c.Red, c.Green, c.Blue));
                        foreach (var (v, k) in new[] { (c.Red, 1), (c.Green, 2), (c.Blue, 3), (c.Alpha, 4) }) sheet.SetPixel(x + 256 * k, y + 256 * i, new SkiaSharp.SKColor(v, v, v));
                    }
            }
            using var image = SkiaSharp.SKImage.FromBitmap(sheet);
            using var saved = File.Create($@"{root}\export\ch_{texture.Name}.png");
            image.Encode(SkiaSharp.SKEncodedImageFormat.Png, 100).SaveTo(saved);
            Console.WriteLine($"{texture.Name} {texture.PlatformData.SizeX} {texture.Format} srgb {texture.SRGB}");
        }
        break;
    case "kinds": // every kind of component in every part, and which parts have it
        var kinds = new ConcurrentDictionary<string, ConcurrentBag<string>>();
        Parallel.ForEach(provider.Files.Values.Where(f => f.Extension == "uasset" && f.Name.StartsWith("Build_")), file =>
        {
            try
            {
                foreach (var e in provider.LoadPackage(file).GetExports().Where(e => e.Name.EndsWith("_GEN_VARIABLE")))
                    kinds.GetOrAdd((e.Class?.Name.Text ?? "?") + (e.Properties.Any(p => p.Name.Text == "bVisible" || p.Name.Text == "bHiddenInGame") ? " hidden?" : ""), _ => []).Add(file.NameWithoutExtension[6..] + "." + e.Name[..^13]);
            }
            catch { }
        });
        foreach (var (k, v) in kinds.OrderBy(k => k.Key)) Console.WriteLine($"{k} {v.Count}: {string.Join(' ', v.Order().Take(14))}");
        break;
    case "signs": // what a sign can show: its layouts, icons, backgrounds and font
        folder = args[1];
        Signs();
        break;
    case "hits": // what stops the player: every part's solid pieces, and the hit shapes of every mesh
        folder = args[1];
        Hits(args.Skip(2).ToHashSet(StringComparer.OrdinalIgnoreCase));
        break;
    case "shape": // the corners of a mesh, with their UVs
        foreach (var a in args.Skip(1))
        {
            var lod = new StaticMeshDto(provider.LoadPackage(a).GetExports().OfType<UStaticMesh>().First(), options).LODs[0];
            Console.WriteLine($"{lod.Vertices.Length} vertices, {lod.Indices.Length / 3} triangles");
            foreach (var v in lod.Vertices.Take(60)) Console.WriteLine($"{v.Position} uv {v.Uv.U:0.##} {v.Uv.V:0.##}");
        }
        break;
    case "who": // which packages in a folder name a text
        Parallel.ForEach(provider.Files.Values.Where(f => f.Extension == "uasset" && f.Path.Contains(args[1], StringComparison.OrdinalIgnoreCase)), f =>
        {
            try { if (Encoding.Latin1.GetString(provider.SaveAsset(f)).Contains(args[2])) Console.WriteLine(f.Path); } catch { }
        });
        break;
    case "items":
        folder = args[1];
        Items();
        break;
    case "gun": // the first person arms and the build gun, with their moves, all as seen from the camera
        folder = args[1];
        Gun();
        break;
    case "parts":
        folder = args[1];
        Parts(args.Skip(2).ToHashSet(StringComparer.OrdinalIgnoreCase));
        break;
}

void Items()
{
    foreach (var sub in new[] { "meshes", "fields", "textures", "icons" }) Directory.CreateDirectory($@"{folder}\{sub}");
    var costs = new ConcurrentDictionary<string, UBlueprintGeneratedClass>();
    Parallel.ForEach(provider.Files.Values.Where(f => f.Extension == "uasset" && f.Name.StartsWith("Recipe_")), file =>
    {
        try
        {
            foreach (var recipe in provider.LoadPackage(file).GetExports().OfType<UBlueprintGeneratedClass>())
                if ((Value<FStructFallback[]>(recipe, "mProduct") ?? []).Any(p => p.GetOrDefault<FPackageIndex?>("ItemClass")?.Load<UBlueprintGeneratedClass>() is { } made && Value<FPackageIndex>(made, "mBuildableClass") is { IsNull: false }))
                    foreach (var cost in Value<FStructFallback[]>(recipe, "mIngredients") ?? [])
                        if (cost.GetOrDefault<FPackageIndex?>("ItemClass")?.Load<UBlueprintGeneratedClass>() is { } item) costs.TryAdd(item.GetPathName(), item);
        }
        catch (Exception e) { problems.Add($"{file.Path}: {e.Message}"); }
    });
    var parts = new SortedDictionary<string, object>();
    foreach (var (path, item) in costs)
        if (Value<FPackageIndex>(item, "mConveyorMesh")?.Load() is UStaticMesh mesh)
        {
            var name = item.Name[..^2];
            if ((Value<FPackageIndex>(item, "mPersistentBigIcon") ?? Value<FPackageIndex>(item, "mSmallIcon"))?.Load() is UTexture icon && icon.Decode(options) is { } image)
                File.WriteAllBytes($@"{folder}\icons\{name}.png", image.Encode(options, out _));
            parts[path] = new { icon = $"icons/{name}.png", draws = Draws(item.Name, [new Piece(mesh, FTransform.Identity, [], null)]) };
        }
        else problems.Add($"{item.Name} has no mConveyorMesh");
    File.WriteAllText(folder + @"\items.json", JsonConvert.SerializeObject(new { parts, meshes = Done(meshes), materials = Done(materials), textures = Done(textures) },
        new JsonSerializerSettings { Formatting = Formatting.Indented, NullValueHandling = NullValueHandling.Ignore }));
    foreach (var p in problems.Distinct()) Console.WriteLine(p);
    Console.WriteLine($"{parts.Count} of {costs.Count} items, {meshes.Count} meshes, {materials.Count} materials, {textures.Count} textures");
}

void Parts(HashSet<string> only)
{
    foreach (var sub in new[] { "meshes", "fields", "textures", "icons" }) Directory.CreateDirectory($@"{folder}\{sub}");
    var descriptors = new ConcurrentDictionary<string, UBlueprintGeneratedClass>();
    Parallel.ForEach(provider.Files.Values.Where(f => f.Extension == "uasset" && f.Name.StartsWith("Recipe_")), file =>
    {
        try
        {
            foreach (var recipe in provider.LoadPackage(file).GetExports().OfType<UBlueprintGeneratedClass>())
                foreach (var product in Value<FStructFallback[]>(recipe, "mProduct") ?? [])
                    if (product.GetOrDefault<FPackageIndex?>("ItemClass")?.Load<UBlueprintGeneratedClass>() is { } desc
                        && Value<FPackageIndex>(desc, "mBuildableClass") is { IsNull: false })
                        descriptors.TryAdd(desc.GetPathName(), desc);
        }
        catch (Exception e) { problems.Add($"{file.Path}: {e.Message}"); }
    });

    var groups = provider.LoadPackage("FactoryGame/Content/FactoryGame/-Shared/Blueprint/BP_GameState").GetExports()
        .Select(e => e.GetOrDefault<FStructFallback[]?>("mSwatchGroupDatum")).First(d => d != null)!
        .ToDictionary(d => d.Get<FPackageIndex>("SwatchGroup").Name, d => d.Get<FPackageIndex>("Swatch").Load()!.GetPathName());
    var parts = new ConcurrentDictionary<string, SortedDictionary<string, object>>();
    Parallel.ForEach(descriptors.Values, new ParallelOptions { MaxDegreeOfParallelism = 6 }, desc =>
    {
        try
        {
            if (Value<FPackageIndex>(desc, "mBuildableClass")?.Load<UBlueprintGeneratedClass>() is not { } building) return;
            var name = building.Name[..^2];
            if (only.Count > 0 && !only.Contains(name)) return;
            var entry = new SortedDictionary<string, object>();
            if ((Value<FPackageIndex>(desc, "mPersistentBigIcon") ?? Value<FPackageIndex>(desc, "mSmallIcon"))?.Load() is UTexture icon && icon.Decode(options) is { } image)
            {
                File.WriteAllBytes($@"{folder}\icons\{name}.png", image.Encode(options, out _));
                entry["icon"] = $"icons/{name}.png";
            }
            // A part without its own swatch starts with the one of its group.
            // Files leave out what a class has by itself: foundations and ramps, and so roofs, have the Ficsit foundation's.
            var native = building;
            while (native.SuperStruct?.Load() is UBlueprintGeneratedClass parent) native = parent;
            var group = Value<FPackageIndex>(building, "mSwatchGroup")?.Name
                ?? (native.SuperStruct?.Name is "FGBuildableFoundationLightweight" or "FGBuildableRampLightweight" ? "FGSwatchGroup_FicsitFoundation" : null);
            if ((Value<FPackageIndex>(building, "mDefaultSwatchCustomizationOverride")?.Load() as UBlueprintGeneratedClass)?.GetPathName() is { } own) entry["swatch"] = own;
            else if (group != null && groups.TryGetValue(group, out var start)) entry["swatch"] = start;
            entry["draws"] = Draws(name, Meshes(building));
            Assembly(building, name, entry);
            if (Lamps(building) is { Count: > 0 } lamps) entry["lamps"] = lamps;
            parts[building.GetPathName()] = entry;
            // The models a railing has for a slope are buildings of their own, which no recipe makes.
            foreach (var variant in Value<FPackageIndex[]>(building, "mAngledVariants") ?? [])
            {
                var sloped = variant.Load<UBlueprintGeneratedClass>()!;
                var other = new SortedDictionary<string, object> { ["draws"] = Draws(sloped.Name[..^2], Meshes(sloped)) };
                if (entry.TryGetValue("swatch", out var swatch)) other["swatch"] = swatch;
                Assembly(sloped, sloped.Name[..^2], other);
                parts[sloped.GetPathName()] = other;
            }
        }
        catch (Exception e) { problems.Add($"{desc.Name}: {e.GetType().Name} {e.Message}"); }
    });

    var (swatches, slots) = Paint();
    File.WriteAllText(folder + @"\parts.json", JsonConvert.SerializeObject(new
    {
        parts = new SortedDictionary<string, SortedDictionary<string, object>>(parts),
        meshes = Done(meshes), materials = Done(materials), textures = Done(textures), swatches, slots
    }, new JsonSerializerSettings { Formatting = Formatting.Indented, NullValueHandling = NullValueHandling.Ignore }));
    File.WriteAllLines(folder + @"\problems.txt", problems.Distinct().Order());
    Console.WriteLine($"{parts.Count} parts, {meshes.Count} meshes, {materials.Count} materials, {textures.Count} textures, {problems.Distinct().Count()} problems");
}

static FTransform Then(FTransform a, FTransform b) { a.Rotation = a.Rotation.GetNormalized(); b.Rotation = b.Rotation.GetNormalized(); var made = a * b; made.Rotation = made.Rotation.GetNormalized(); return made; }

// "SFR1", bones, sections, moves. Each section: its material's number, vertices, corners, then positions, normals, tangents with a sign, UVs,
// four bones and four weights for each vertex, and the corners. Each move: pictures, pictures a second, then for each picture and bone
// where it takes the mesh as it was modelled: the x, y and z axis and the origin, as the camera sees them, x ahead and z up.
// The last bone is where the light in front of the gun starts.
void Gun()
{
    foreach (var sub in new[] { "meshes", "textures" }) Directory.CreateDirectory($@"{folder}\{sub}");
    const string player = "/Game/FactoryGame/Character/Player/", gunFolder = "/Game/FactoryGame/Equipment/BuildGun/", first = player + "Animation/FirstPerson/";
    T Of<T>(string package) => provider.LoadPackage(package).GetExports().OfType<T>().First();
    var blueprint = provider.LoadPackage(gunFolder + "BP_BuildGun").GetExports().ToArray();
    FTransform Placed(string component)
    {
        var e = blueprint.First(x => x.Name == component + "_GEN_VARIABLE");
        return new FTransform(e.GetOrDefault("RelativeRotation", new FRotator(0, 0, 0)).Quaternion(), e.GetOrDefault("RelativeLocation", FVector.ZeroVector), e.GetOrDefault("RelativeScale3D", new FVector(1, 1, 1)));
    }
    var arms = new SkeletalMeshDto(Of<USkinnedAsset>(player + "Mesh/SK_Pioneer_1P_01"), options);
    var gun = new SkeletalMeshDto(Of<USkinnedAsset>(gunFolder + "Mesh/SK_BuildGun_01"), options);
    var chain = new SkeletalMeshDto(Of<USkinnedAsset>(gunFolder + "Mesh/SK_BuildGun_Attach_ChainLoop_01"), options);
    var skeleton = Of<USkeleton>(player + "Mesh/1PCharacter_Skeleton");
    var hold = skeleton.ReferenceSkeleton;
    // The mesh stands in the capsule as Char_Player says, and the eyes are 64 above the capsule's middle.
    var body = blueprint.Length > 0 ? provider.LoadPackage(player + "Char_Player").GetExports().First(x => x.Name == "CharacterMesh0") : null;
    var seen = new FTransform(body!.GetOrDefault<FRotator>("RelativeRotation").Quaternion(), body.GetOrDefault<FVector>("RelativeLocation") - new FVector(0, 0, 64), new FVector(1, 1, 1));

    var file = "gun.rig";
    using var w = new BinaryWriter(File.Create($@"{folder}\{file}"));
    var worn = new List<string?>();
    var sections = new List<Action>();
    int armBones = arms.Bones.Length, gunBones = gun.Bones.Length, count = armBones + gunBones + 2;
    void Add(SkeletalMeshDto mesh, int from, int? rigid, Func<string, bool> wanted, Func<int, string?> material)
    {
        var lod = mesh.LODs.First(l => l.Indices.Length > 0);
        // Only the right arm: the left one is never in the picture in these moves.
        foreach (var (s, side) in lod.Sections.SelectMany(s => (mesh == arms ? new[] { "_r" } : [""]).Select(side => (s, side))))
        {
            var used = material(s.MaterialIndex);
            Console.WriteLine($"section {s.MaterialIndex} {used} {s.NumFaces}");
            if (used == null || !wanted(used)) continue;
            var corners = lod.Indices.Skip((int) s.FirstIndex).Take((int) s.NumFaces * 3).Select(i => (int) i).ToArray();
            // The body stands still here, so what joins it to the arms would be stretched. Only the sleeves below the elbow are in the picture.
            if (mesh == arms) corners = corners.Chunk(3).Where(three => three.All(c => lod.Vertices[c].Influences.All(b => b.Weight < 0.01 || (IsArm(arms.Bones, b.Bone) || !used.Contains("Torso")))) && arms.Bones[lod.Vertices[three[0]].Influences.MaxBy(b => b.Weight).Bone].Name.Contains(side)).SelectMany(three => three).ToArray();
            var own = corners.Distinct().Order().ToArray();
            var at = own.Select((v, i) => (v, i)).ToDictionary(x => x.v, x => x.i);
            worn.Add(used);
            // The sleeve goes on along the forearm from where it was cut off, out of the picture.
            var (longer, more) = used.Contains("Torso") ? Longer(arms, lod.Vertices, own, corners) : ([], []);
            var number = worn.Count - 1;
            sections.Add(() =>
            {
                void Three(double x, double y, double z) { w.Write((float) x); w.Write((float) y); w.Write((float) z); }
                w.Write(number); w.Write(own.Length + longer.Count); w.Write(corners.Length + more.Count);
                var all = own.Concat(longer.Select(x => x.From)).Select(i => lod.Vertices[i]).ToArray();
                for (var i = 0; i < all.Length; i++) { var p = all[i].Position + (i < own.Length ? FVector.ZeroVector : longer[i - own.Length].By); Three(p.X, p.Y, p.Z); }
                foreach (var v in all) Three(v.Normal.X, v.Normal.Y, v.Normal.Z);
                foreach (var v in all) { Three(v.Tangent.X, v.Tangent.Y, v.Tangent.Z); w.Write((float) (v.Normal.W == 0 ? v.Tangent.W : v.Normal.W)); }
                foreach (var v in all) { w.Write(v.Uv.U); w.Write(v.Uv.V); }
                for (var n = 0; n < all.Length; n++)
                {
                    var v = all[n];
                    var only = n < own.Length ? rigid : longer[n - own.Length].Bone;
                    var most = v.Influences.OrderByDescending(b => b.Weight).Take(4).ToArray();
                    var sum = most.Sum(b => b.Weight);
                    for (var i = 0; i < 4; i++) w.Write(only ?? from + (i < most.Length ? most[i].Bone : 0));
                    for (var i = 0; i < 4; i++) w.Write(only != null || most.Length == 0 ? i == 0 ? 1f : 0f : i < most.Length ? most[i].Weight / sum : 0f);
                }
                foreach (var c in corners) w.Write(at[c]);
                foreach (var c in more) w.Write(c < 0 ? own.Length - 1 - c : at[c]);
            });
        }
    }
    var dressed = body.GetOrDefault<FPackageIndex?[]>("OverrideMaterials", []);
    Add(arms, 0, null, m => m.Contains("Gloves") || m.Contains("Torso"), i => (i < dressed.Length ? Material(dressed[i]!) : null) ?? Material(arms.Materials[i].Material!));
    Add(gun, armBones, null, _ => true, i => Material(gun.Materials[i].Material!));
    Add(chain, 0, armBones + gunBones, _ => true, i => Material(blueprint.First(x => x.Name == "SK_Buildgun_Attach_ChainLoop_01_GEN_VARIABLE").GetOrDefault<FPackageIndex?[]>("OverrideMaterials", []).ElementAtOrDefault(i) ?? chain.Materials[i].Material!));

    (string Name, string Arms, string? Gun)[] moves = [("idle", "BuildGunIdle_01", null), ("equip", "BuildgunEquip_01", "BuildgunEquip_01"), ("scan", "BuildgunScan_03", "BuildgunScan_03"), ("build", "BuildGunPrimary_01", "BuildGunPrimary_01"),
        ("dismantle", "BuildgunDismantle_01", "BuildgunDismantle_01"), ("run", "BuildGunRunFwd_01", "BuildGunRunFwd_01"), ("sprint", "BuildGunSprint_01", "BuildGunSprint_01")];
    w.Write("SFR1"u8); w.Write(count); w.Write(sections.Count); w.Write(moves.Length);
    foreach (var write in sections) write();
    var (armRest, gunRest) = (Bones(arms.Bones, null, 0), Bones(gun.Bones, null, 0));
    var (gunAt, chainAt, lightAt) = (Placed("BuildGun_Skl_01"), Placed("SK_Buildgun_Attach_ChainLoop_01"), Placed("HoloFP"));
    var socket = Array.FindIndex(arms.Bones.ToArray(), b => b.Name == "buildgun_Socket"); var handle = Array.FindIndex(gun.Bones.ToArray(), b => b.Name == "handle");
    foreach (var (name, armMove, gunMove) in moves)
    {
        var a = Of<UAnimSequence>(first + armMove); var g = gunMove == null ? null : Of<UAnimSequence>(gunFolder + "Animation/" + gunMove);
        var length = Math.Max(a.SequenceLength, g?.SequenceLength ?? 0); var frames = (int) Math.Round(length * 30) + 1;
        Console.WriteLine($"{name}: {a.NumFrames} pictures in {a.SequenceLength}, gun {g?.NumFrames} in {g?.SequenceLength}, {a.AdditiveAnimType}");
        w.Write(frames); w.Write(30f);
        for (var f = 0; f < frames; f++)
        {
            var arm = Bones(arms.Bones, a, f / 30f); var parts = Bones(gun.Bones, g, f / 30f);
            var held = Then(Then(gunAt, arm[socket]), seen);
            if (f == 0) Console.WriteLine($"  held at {held.Translation} turned {held.Rotation.Rotator()}");
            foreach (var t in arm.Select((t, i) => Then(Then(armRest[i].Inverse(), t), seen)).Concat(parts.Select((t, i) => Then(Then(gunRest[i].Inverse(), t), held))).Append(Then(Then(chainAt, parts[handle]), held)).Append(Then(lightAt, held)))
                foreach (var v in new[] { t.TransformVector(new FVector(1, 0, 0)), t.TransformVector(new FVector(0, 1, 0)), t.TransformVector(new FVector(0, 0, 1)), t.TransformPosition(FVector.ZeroVector) })
                { w.Write((float) v.X); w.Write((float) v.Y); w.Write((float) v.Z); }
        }
    }
    File.WriteAllText(folder + @"\parts.json", JsonConvert.SerializeObject(new
    {
        parts = new { }, meshes = Done(meshes), materials = Done(materials), textures = Done(textures), rig = new { file, materials = worn, moves = moves.Select(m => m.Name).ToArray() }
    }, new JsonSerializerSettings { Formatting = Formatting.Indented, NullValueHandling = NullValueHandling.Ignore }));
    foreach (var p in problems.Distinct().Order()) Console.WriteLine(p);
}

static bool IsArm(IReadOnlyList<MeshBoneDto> bones, int bone)
{
    for (; bone >= 0; bone = bones[bone].ParentIndex) if (bones[bone].Name.StartsWith("lowerarm")) return true;
    return false;
}

// Corners below 0 are the new ones: -1 is the first.
static (List<(int From, FVector By, int Bone)>, List<int>) Longer(SkeletalMeshDto arms, SkinnedMeshVertex[] vertices, int[] own, int[] corners)
{
    var rest = Bones(arms.Bones, null, 0);
    int Bone(string name) => Array.FindIndex(arms.Bones.ToArray(), b => b.Name == name);
    var (made, more) = (new List<(int From, FVector By, int Bone)>(), new List<int>());
    string At(int v) => $"{vertices[v].Position.X:0.00} {vertices[v].Position.Y:0.00} {vertices[v].Position.Z:0.00}";
    var edges = corners.Chunk(3).SelectMany(t => new[] { (t[0], t[1]), (t[1], t[2]), (t[2], t[0]) }).ToArray();
    var known = edges.Select(e => At(e.Item1) + '/' + At(e.Item2)).ToHashSet();
    foreach (var side in new[] { "_l", "_r" })
    {
        var (elbow, hand) = (rest[Bone("lowerarm" + side)].Translation, rest[Bone("hand" + side)].Translation);
        var way = (elbow - hand).GetSafeNormal();
        bool IsAbove(int v) => vertices[v].Influences.All(b => b.Weight < 0.01 || arms.Bones[b.Bone].Name.EndsWith(side)) && ((vertices[v].Position - hand) | way) > ((elbow - hand) | way) * 0.7f;
        foreach (var (a, b) in edges.Where(e => !known.Contains(At(e.Item2) + '/' + At(e.Item1)) && IsAbove(e.Item1) && IsAbove(e.Item2)))
        {
            foreach (var v in new[] { a, b }) made.Add((v, way * 30, Bone("lowerarm" + side)));
            var (c, d) = (-made.Count + 1, -made.Count);
            more.AddRange([b, a, c, b, c, d]);
        }
    }
    Console.WriteLine($"{more.Count / 3} triangles more for the sleeves");
    return (made, more);
}

// Where each bone is so many seconds into an animation, or at rest.
static FTransform[] Bones(IReadOnlyList<MeshBoneDto> bones, UAnimSequence? animation, float seconds)
{
    var skeleton = animation?.Skeleton.Load<USkeleton>();
    var sequence = animation != null ? skeleton!.ConvertAnims(animation).Sequences[0] : null;
    var made = new FTransform[bones.Count];
    for (var i = 0; i < made.Length; i++)
    {
        FQuat turn = bones[i].Transform.Rotation; FVector place = bones[i].Transform.Translation, size = bones[i].Transform.Scale3D;
        if (sequence != null && skeleton!.ReferenceSkeleton.FinalNameToIndexMap.TryGetValue(bones[i].Name, out var track) && track < sequence.Tracks.Count)
            // The last picture is at the end, so there is one more than there are steps between them.
            sequence.Tracks[track].GetBoneTransform(Math.Min(seconds / animation!.SequenceLength, 1) * (sequence.NumFrames - 1), sequence.NumFrames, ref turn, ref place, ref size);
        turn.Normalize();
        made[i] = new FTransform(turn, place, size);
        if (bones[i].ParentIndex >= 0) made[i] *= made[bones[i].ParentIndex];
        made[i].Rotation = made[i].Rotation.GetNormalized();
    }
    return made;
}

void Hits(HashSet<string> only)
{
    var list = JsonConvert.DeserializeObject<Newtonsoft.Json.Linq.JObject>(File.ReadAllText(@"C:\SatisfactoryModels\unreal\parts.json"))!;
    var parts = new ConcurrentDictionary<string, object>();
    var shapes = new ConcurrentDictionary<string, object?>();
    void Learn(UObject? mesh)
    {
        if (mesh is UStaticMesh still && !shapes.ContainsKey(mesh.GetPathName())) shapes[mesh.GetPathName()] = Shapes(still.BodySetup?.Load() as UBodySetup);
    }
    Parallel.ForEach(((Newtonsoft.Json.Linq.JObject) list["parts"]!).Properties().Select(p => p.Name), new ParallelOptions { MaxDegreeOfParallelism = 6 }, path =>
    {
        try
        {
            if (only.Count > 0 && !only.Contains(path[(path.LastIndexOf('.') + 1)..^2])) return;
            var building = provider.LoadPackageObject<UBlueprintGeneratedClass>(path.Replace("/Factory/Mam/", "/Factory/MAM/")); // the game spells this folder in two ways
            var found = new List<object>();
            if (Value<FPackageIndex>(building, "mInstanceDataCDO")?.Load() is { } data)
                foreach (var i in data.GetOrDefault<FStructFallback[]>("Instances", []))
                {
                    var mesh = i.GetOrDefault<FPackageIndex?>("StaticMesh")?.Load();
                    Learn(mesh);
                    found.Add(new { name = "instance", kind = "instance", mesh = mesh?.GetPathName(), at = Ten(i.GetOrDefault("RelativeTransform", FTransform.Identity)), profile = i.GetOrDefault<FName>("CollisionProfileName").Text, seen = true });
                }
            using var actor = new BlueprintActorDto(building);
            void Step(SceneComponentDto? c, FTransform parent)
            {
                if (c == null) return;
                var own = c.Transform;
                if (Inherited(building, c.Name, "RelativeLocation", out FVector location)) own.Translation = location;
                if (Inherited(building, c.Name, "RelativeRotation", out FRotator rotation)) own.Rotation = rotation.Quaternion();
                if (Inherited(building, c.Name, "RelativeScale3D", out FVector scale)) own.Scale3D = scale;
                var place = own * parent;
                UObject? mesh = null;
                if (c is StaticMeshComponentDto shown) mesh = shown.MeshPtr.Load();
                else if (c is SkeletalMeshComponentDto moving) mesh = moving.MeshPtr.Load();
                else if (Inherited(building, c.Name, "StaticMesh", out FPackageIndex? above) || (above = OfKind(building, c.Name)) != null) mesh = above?.Load();
                Learn(mesh);
                string? cls = null, profile = null, enabled = null, pawn = null;
                double[]? box = null;
                for (var t = building; t != null; t = t.SuperStruct?.Load() as UBlueprintGeneratedClass)
                    foreach (var e in t.Owner!.GetExports().Where(e => (e.Name == c.Name || e.Name == c.Name + "_GEN_VARIABLE") && (e.Outer?.Name.Text == t.Name || e.Outer?.Name.Text == t.ClassDefaultObject?.Name)))
                    {
                        cls = e.Class?.Name.Text;
                        if (e.TryGetValue(out FVector extent, "BoxExtent")) box ??= [extent.X, extent.Y, extent.Z];
                        if (e.TryGetValue(out float radius, "CapsuleRadius")) box ??= [radius, e.GetOrDefault<float>("CapsuleHalfHeight")];
                        if (e.TryGetValue(out radius, "SphereRadius")) box ??= [radius];
                        if (e.GetOrDefault<FStructFallback?>("BodyInstance") is not { } body) continue;
                        if (body.TryGetValue(out FName p, "CollisionProfileName")) profile ??= p.Text;
                        if (body.TryGetValue(out FName on, "CollisionEnabled")) enabled ??= on.Text;
                        foreach (var r in body.GetOrDefault<FStructFallback?>("CollisionResponses")?.GetOrDefault<FStructFallback[]?>("ResponseArray") ?? [])
                            if (r.GetOrDefault<FName>("Channel").Text == "Pawn") pawn ??= r.GetOrDefault<FName>("Response").Text;
                    }
                if (mesh != null || box != null || c is ShapeComponentDto)
                    foreach (var at in c is InstancedStaticMeshComponentDto { Transforms.Length: > 0 } many ? many.Transforms.Select(t => t * place) : [place])
                        found.Add(new { name = c.Name, kind = cls ?? c.GetType().Name, mesh = mesh?.GetPathName(), at = Ten(at), box, profile, enabled, pawn, seen = c is not PrimitiveComponentDto { IsVisible: false } });
                foreach (var child in c.Children.Concat(c.AttachedActors.Select(a => a.RootComponent))) Step(child, place);
            }
            Step(actor.RootComponent, FTransform.Identity);
            var native = building;
            while (native.SuperStruct?.Load() is UBlueprintGeneratedClass parent) native = parent;
            parts[path] = new { native = native.SuperStruct?.Name, found };
        }
        catch (Exception e) { problems.Add($"{path}: {e.GetType().Name} {e.Message}"); }
    });
    // Meshes that are only pieces: belts, poles, lifts.
    Parallel.ForEach(((Newtonsoft.Json.Linq.JObject) list["meshes"]!).Properties().Select(p => p.Name).Where(p => p.StartsWith("/Game")), new ParallelOptions { MaxDegreeOfParallelism = 6 }, path =>
    {
        try { Learn(provider.LoadPackageObject(path)); } catch (Exception e) { problems.Add($"{path}: {e.GetType().Name} {e.Message}"); }
    });
    File.WriteAllText(folder + @"\survey.json", JsonConvert.SerializeObject(new { parts = new SortedDictionary<string, object>(parts), shapes = new SortedDictionary<string, object?>(shapes) }, Formatting.None, new JsonSerializerSettings { NullValueHandling = NullValueHandling.Ignore }));
    foreach (var p in problems.Distinct().Order()) Console.WriteLine(p);
    Console.WriteLine($"{parts.Count} parts, {shapes.Count} meshes");
}

static float[] Ten(FTransform t) => [(float) t.Translation.X, (float) t.Translation.Y, (float) t.Translation.Z, (float) t.Rotation.X, (float) t.Rotation.Y, (float) t.Rotation.Z, (float) t.Rotation.W, (float) t.Scale3D.X, (float) t.Scale3D.Y, (float) t.Scale3D.Z];

object? Shapes(UBodySetup? body)
{
    if (body?.AggGeom is not { } g) return new { trace = body?.CollisionTraceFlag.ToString() ?? "no body" };
    float[] Turn(FRotator r) { var q = r.Quaternion(); return [(float) q.X, (float) q.Y, (float) q.Z, (float) q.W]; }
    float[] Three(FVector v) => [(float) v.X, (float) v.Y, (float) v.Z];
    return new
    {
        trace = body.CollisionTraceFlag.ToString(), off = body.CollisionReponse == EBodyCollisionResponse.BodyCollision_Disabled ? true : (bool?) null,
        boxes = g.BoxElems.Select(b => new { at = Three(b.Center), turn = Turn(b.Rotation), size = new[] { b.X, b.Y, b.Z }, on = b.CollisionEnabled.ToString() }).ToArray(),
        balls = g.SphereElems.Select(b => new { at = Three(b.Center), radius = b.Radius, on = b.CollisionEnabled.ToString() }).ToArray(),
        capsules = g.SphylElems.Select(b => new { at = Three(b.Center), turn = Turn(b.Rotation), radius = b.Radius, length = b.Length, on = b.CollisionEnabled.ToString() }).ToArray(),
        hulls = g.ConvexElems.Select(h => new { at = Ten(h.Transform), corners = h.VertexData.SelectMany(Three).ToArray(), on = h.CollisionEnabled.ToString() }).ToArray(),
        tapered = g.TaperedCapsuleElems.Length
    };
}

void Signs()
{
    foreach (var sub in new[] { "textures", "fonts" }) Directory.CreateDirectory($@"{folder}\{sub}");
    const string signs = "FactoryGame/Content/FactoryGame/Interface/UI/InGame/Signs/", shared = "FactoryGame/Content/FactoryGame/Interface/";
    foreach (var face in new[] { "Regular", "SemiBold", "Bold" }) File.WriteAllBytes($@"{folder}\fonts\OpenSans-{face}.ttf", provider.SaveAsset(shared + $"Font/OpenSans-{face}.ufont")[4..]); // after its length

    var icons = new SortedDictionary<int, object>();
    var ids = new Dictionary<string, int>(); // by picture
    var library = provider.LoadPackage(shared[..^10] + "-Shared/Blueprint/IconLibrary").GetExports().First(e => e.ExportType == "FGIconLibrary");
    foreach (var icon in library.GetOrDefault<FStructFallback[]>("mIconData"))
    {
        var kind = icon.GetOrDefault<FName>("IconType").Text.Split("::")[^1];
        try
        {
            var tinted = kind is "ESIT_Monochrome" or "ESIT_Material";
            if (!icon.TryGetValue(out FSoftObjectPath path, "Texture") || !path.TryLoad(out var found)) continue;
            if (found is UTexture picture)
            {
                icons[icon.GetOrDefault<int>("ID")] = new { texture = Texture(picture), tinted };
                ids.TryAdd(picture.GetPathName(), icon.GetOrDefault<int>("ID"));
            }
            else if (found is UMaterialInterface material)
            {
                var p = new CMaterialParams2();
                material.GetParams(p, EMaterialDepth.AllLayersNoRef);
                icons[icon.GetOrDefault<int>("ID")] = new { texture = p.Textures.TryGetValue("Texture", out var used) && Loaded(used) is { } t ? Texture(t) : null, tinted, numbers = new SortedDictionary<string, float>(p.Scalars.ToDictionary()) };
            }
        }
        catch (Exception e) { problems.Add($"icon {icon.GetOrDefault<int>("ID")}: {e.GetType().Name} {e.Message}"); }
    }
    var types = new SortedDictionary<string, object>();
    foreach (var file in provider.Files.Values.Where(f => f.Extension == "uasset" && f.Name.StartsWith("Build_StandaloneWidgetSign_")))
        foreach (var type in provider.LoadPackage(file).GetExports().OfType<UBlueprintGeneratedClass>())
        {
            var kind = Value<FPackageIndex>(type, "mSignTypeDescriptor")!.Load<UBlueprintGeneratedClass>()!;
            var (size, picture) = (Value<FVector2D>(kind, "mSignCanvasDimensions"), Value<FIntPoint>(type, "mSignDrawSize"));
            float[] Rgba(string name) { var c = Value<FLinearColor>(kind, name); return [c.R, c.G, c.B, c.A]; }
            types[type.GetPathName()] = new
            {
                size = new[] { size.X, size.Y }, picture = new[] { picture.X, picture.Y }, foreground = Rgba("mDefaultForegroundColor"), background = Rgba("mDefaultBackgroundColor"), auxiliary = Rgba("mDefaultAuxiliaryColor"),
                texts = Value<UScriptMap>(kind, "mTextElementNameMap")?.Properties.ToDictionary(p => p.Key.GenericValue!.ToString()!, p => p.Value!.GenericValue!.ToString()),
                icons = Value<UScriptMap>(kind, "mIconElementNameMap")?.Properties.ToDictionary(p => p.Key.GenericValue!.ToString()!, p => (p.Value!.GenericValue as FPackageIndex)?.Load() is UTexture icon && ids.TryGetValue(icon.GetPathName(), out var id) ? id : (int?) null),
                layout = Value<FSoftObjectPath[]>(kind, "mPrefabArray")?.FirstOrDefault().AssetPathName.Text.Split('.')[^1]
            };
        }

    var layouts = new SortedDictionary<string, object>();
    foreach (var file in provider.Files.Values.Where(f => f.Extension == "uasset" && f.Path.StartsWith(signs + "SignLayouts/", StringComparison.OrdinalIgnoreCase)))
    {
        var all = provider.LoadPackage(file).GetExports().ToArray();
        var manager = all.First(e => e.ExportType == "BPW_SignLayoutManager_C");
        var tree = all.First(e => e.ExportType == "WidgetTree").GetOrDefault<FPackageIndex>("RootWidget").Load()!;
        Dictionary<string, string?> Names(string map) => manager.GetOrDefault<UScriptMap?>(map)?.Properties.ToDictionary(p => p.Key.GenericValue!.ToString()!, p => (p.Value?.GenericValue as FPackageIndex)?.Load()?.Name) ?? [];
        string?[] List(string array) => manager.GetOrDefault<FPackageIndex?[]>(array, []).Select(w => w?.Load()?.Name).ToArray();
        var size = Value<FVector2D>(manager.GetOrDefault<FPackageIndex>("mSignTypeDescriptor").Load<UBlueprintGeneratedClass>()!, "mSignCanvasDimensions");
        layouts[file.NameWithoutExtension + "_C"] = new { size = new[] { size.X, size.Y }, images = Names("mImages"), texts = Names("mTexts"), plates = List("mOtherColorImages"), backgroundColored = List("mUsesBackgroundColor"), root = Widget(tree) };
    }

    Texture((UTexture) provider.LoadPackage(shared + "UI/Assets/Shared/WindowWidget/RectangleBackground_Rounded").GetExports().First(e => e is UTexture));
    File.WriteAllText(folder + @"\signs.json", JsonConvert.SerializeObject(new { types, layouts, icons, textures = Done(textures) }, new JsonSerializerSettings { Formatting = Formatting.Indented, NullValueHandling = NullValueHandling.Ignore }));
    foreach (var problem in problems.Distinct().Order()) Console.WriteLine(problem);
    Console.WriteLine($"{types.Count} signs, {layouts.Count} layouts, {icons.Count} icons, {textures.Count} textures");
}

// A widget with everything its class doesn't already say, and what is in it.
object Widget(UObject widget)
{
    var slot = widget.GetOrDefault<FPackageIndex?>("Slot")?.Load();
    var children = widget.GetOrDefault<FPackageIndex[]>("Slots", []).Select(s => s.Load()?.GetOrDefault<FPackageIndex?>("Content")?.Load())
        .Where(w => w != null && w.ExportType != "BPW_SignLayoutManager_C").Select(w => Widget(w!)).ToArray();
    var at = new SortedDictionary<string, object>();
    if (slot != null)
    {
        var data = slot.GetOrDefault<FStructFallback?>("LayoutData");
        // The engine's own start values for whatever a file leaves out.
        var offset = data?.GetOrDefault<FStructFallback?>("Offsets"); var anchors = data?.GetOrDefault<FStructFallback?>("Anchors");
        if (slot.ExportType == "CanvasPanelSlot")
        {
            at["offset"] = Sides(offset, 0, 0, 100, 30);
            at["anchors"] = Pair(anchors, "Minimum").Concat(Pair(anchors, "Maximum")).ToArray();
            at["alignment"] = Pair(data, "Alignment");
            at["auto"] = slot.GetOrDefault<bool>("bAutoSize");
        }
        else
        {
            at["padding"] = Sides(slot.GetOrDefault<FStructFallback?>("Padding"), 0, 0, 0, 0);
            var overlay = slot.ExportType == "OverlaySlot";
            at["across"] = slot.GetOrDefault("HorizontalAlignment", new FName(overlay ? "HAlign_Left" : "HAlign_Fill")).Text.Split("::")[^1];
            at["down"] = slot.GetOrDefault("VerticalAlignment", new FName(overlay ? "VAlign_Top" : "VAlign_Fill")).Text.Split("::")[^1];
            at["fill"] = slot.GetOrDefault<FStructFallback?>("Size")?.GetOrDefault<FName>("SizeRule").Text.EndsWith("Fill") ?? false;
        }
    }
    var brush = widget.GetOrDefault<FStructFallback?>("Brush");
    var style = widget.GetOrDefault<FStructFallback?>("DefaultTextStyleOverride")?.GetOrDefault<FStructFallback?>("Font");
    return new
    {
        kind = widget.ExportType, name = widget.Name, slot = at.Count > 0 ? at : null, children = children.Length > 0 ? children : null,
        brush = brush == null ? null : new
        {
            texture = brush.GetOrDefault<FPackageIndex?>("ResourceObject")?.Load() is UTexture t ? Texture(t) : null, box = brush.GetOrDefault<FName>("DrawAs").Text?.EndsWith("Box") ?? false,
            size = Pair(brush, "ImageSize", 32), margin = Sides(brush.GetOrDefault<FStructFallback?>("Margin"), 0, 0, 0, 0)
        },
        text = style == null ? null : new
        {
            face = style.GetOrDefault<FName>("TypefaceFontName").Text, size = style.GetOrDefault<float>("Size"), justify = widget.GetOrDefault<FName>("Justification").Text?.Split("::")[^1] ?? "Left", wrap = widget.GetOrDefault<float>("WrapTextAt"),
            margin = Sides(widget.GetOrDefault<FStructFallback?>("Margin"), 0, 0, 0, 0), line = widget.GetOrDefault("LineHeightPercentage", 1f)
        }
    };
}

static float[] Sides(FStructFallback? of, float left, float top, float right, float bottom) =>
    [of?.GetOrDefault("Left", left) ?? left, of?.GetOrDefault("Top", top) ?? top, of?.GetOrDefault("Right", right) ?? right, of?.GetOrDefault("Bottom", bottom) ?? bottom];

static double[] Pair(FStructFallback? of, string name, double otherwise = 0)
{
    if (of == null) return [otherwise, otherwise];
    if (of.TryGetValue(out FVector2D pair, name)) return [pair.X, pair.Y];
    return of.TryGetValue(out FStructFallback parts, name) ? [parts.GetOrDefault("X", otherwise), parts.GetOrDefault("Y", otherwise)] : [otherwise, otherwise];
}

static SortedDictionary<string, T> Done<T>(ConcurrentDictionary<string, Lazy<T?>> all) where T : class =>
    new(all.Where(p => p.Value.Value != null).ToDictionary(p => p.Key, p => p.Value.Value!), StringComparer.Ordinal);

// The 28 swatches point to the color slots of a new game. A finish brings its own metalness and roughness.
(object, object) Paint()
{
    var colors = provider.LoadPackage("FactoryGame/Content/FactoryGame/-Shared/Blueprint/BP_BuildableSubsystem").GetExports()
        .Select(e => e.GetOrDefault<FStructFallback[]?>("mColorSlots_Data")).First(s => s != null)!;
    float[] Rgb(FLinearColor c) => [c.R, c.G, c.B];
    var slots = colors.Select(c => new
    {
        primary = Rgb(c.GetOrDefault<FLinearColor>("PrimaryColor")), secondary = Rgb(c.GetOrDefault<FLinearColor>("SecondaryColor")),
        finish = c.GetOrDefault<FPackageIndex?>("PaintFinish")?.ResolvedObject?.GetPathName()
    }).ToArray();
    var swatches = new SortedDictionary<string, object>();
    foreach (var file in provider.Files.Values.Where(f => f.Extension == "uasset" && (f.Name.StartsWith("SwatchDesc_") || f.Name.StartsWith("PaintFinishDesc_"))))
        foreach (var type in provider.LoadPackage(file).GetExports().OfType<UBlueprintGeneratedClass>())
        {
            var entry = new SortedDictionary<string, object> { ["id"] = Value<int>(type, "ID") };
            if (file.Name.StartsWith("Paint"))
            {
                entry["metallic"] = Value<float>(type, "MetallicValue");
                entry["roughness"] = Value<float>(type, "RoughnessValue");
                if (Value<bool>(type, "mHasForcedColor")) entry["color"] = Rgb(Value<FLinearColor>(type, "mForcedColor"));
            }
            swatches[type.GetPathName()] = entry;
        }
    return (swatches, slots);
}

List<Draw> Draws(string owner, IEnumerable<Piece> pieces)
{
    var draws = new List<Draw>();
    foreach (var (mesh, at, overrides, data, dims, turns) in pieces)
    {
        if (Mesh(mesh) is not { } info) continue;
        var changed = overrides.Select(o => o is { IsNull: false } ? Material(o) : null).ToArray();
        var t = at.Translation; var r = at.Rotation; var s = at.Scale3D;
        draws.Add(new Draw(mesh.GetPathName(), [(float) t.X, (float) t.Y, (float) t.Z, (float) r.X, (float) r.Y, (float) r.Z, (float) r.W, (float) s.X, (float) s.Y, (float) s.Z],
            changed.Any(c => c != null) ? changed : null, data is { Length: > 0 } && data.Any(d => d != 0) ? data : null, dims ? null : false, turns ? true : null));
    }
    if (draws.Count == 0) problems.Add($"{owner}: no mesh");
    return draws;
}

// How the bones move from the resting pose to how a machine stands while it is off. That is the first moment of an animation, named by
// the starting state of the machine's animation blueprint (BakedStateMachines, then the constants of the state's sequence evaluator).
// The Quantum Encoder's is the resting pose itself.
FTransform[]? Off(USkinnedAsset mesh)
{
    var name = mesh.Name switch
    {
        "SK_TruckStation" => "TruckStation/Animation/TruckStation_Idle",
        "SK_Fracker_01" => "FrackingSmasher/Animation/Startup_01",
        "SK_Generator_Nuclear" => "GeneratorNuclear/Animation/Startup_01",
        "SK_GeneratorGeoThermal" => "GeneratorGeoThermal/Animation/Producing",
        "SK_MinerMk1" => "MinerMk2/Animation/Startup",
        "SK_MinerMk2" => "MinerMk2/Animation/Startup",
        "SK_Packager_01" => "Packager/Animation/StartProducing_01",
        "SK_ResourceSink" => "ResourceSink/Animation/Startup_01",
        "SK_DockingPlatform_01" => "Train/Station/Animation/Load_01",
        "SK_AlienPower_01" => "AlienPower/Animation/AlienPower_Idle0",
        _ => null
    };
    if (name == null) return null;
    var bones = new SkeletalMeshDto(mesh, options).Bones;
    var rest = Posed(bones, null);
    return Posed(bones, provider.LoadPackage("/Game/FactoryGame/Buildable/Factory/" + name).GetExports().OfType<UAnimSequence>().First()).Select((at, i) => rest[i].Inverse() * at).ToArray();
}

// Where each bone is, at the first moment of an animation or at rest.
static FTransform[] Posed(IReadOnlyList<MeshBoneDto> bones, UAnimSequence? animation)
{
    var skeleton = animation?.Skeleton.Load<USkeleton>();
    var tracks = animation != null ? skeleton!.ConvertAnims(animation).Sequences[0].Tracks : null;
    var made = new FTransform[bones.Count];
    for (var i = 0; i < made.Length; i++)
    {
        FQuat turn = bones[i].Transform.Rotation; FVector place = bones[i].Transform.Translation, size = bones[i].Transform.Scale3D;
        if (tracks != null && skeleton!.ReferenceSkeleton.FinalNameToIndexMap.TryGetValue(bones[i].Name, out var track) && track < tracks.Count)
            tracks[track].GetBoneTransform(0, 1, ref turn, ref place, ref size);
        made[i] = new FTransform(turn, place, size);
        if (bones[i].ParentIndex >= 0) made[i] *= made[bones[i].ParentIndex];
    }
    return made;
}

MeshInfo? Mesh(UObject mesh) => meshes.GetOrAdd(mesh.GetPathName(), key => new(() =>
{
    try
    {
        return mesh switch
        {
            UStaticMesh still => WriteMesh(key, new StaticMeshDto(still, options)) with { Field = WriteField(key, still) },
            USkinnedAsset skinned => WriteMesh(key, new SkeletalMeshDto(skinned, options), Off(skinned)),
            _ => null
        };
    }
    catch (Exception e) { problems.Add($"{key}: {e.GetType().Name} {e.Message}"); return null; }
})).Value;

// Little-endian: "SFM1", LOD count; for each LOD its screen size, whether it is the full Nanite mesh, UV sets, vertices, indices,
// sections (slot, first index, triangles), then positions, normals, tangents with a sign, each UV set, BGRA colors, indices.
MeshInfo WriteMesh<T>(string key, MeshDto<T> dto, FTransform[]? moved = null) where T : struct, IMeshVertex
{
    using var _ = dto;
    var file = $"meshes/{Safe(key)}.mesh";
    using var w = new BinaryWriter(File.Create($@"{folder}\{file}"));
    w.Write("SFM1"u8);
    var lods = dto.LODs.Where(l => l.Indices.Length > 0).ToArray();
    w.Write(lods.Length);
    foreach (var lod in lods)
    {
        w.Write(lod.ScreenSize);
        w.Write(lod.IsNanite ? 1 : 0);
        w.Write(1 + lod.ExtraUvs.Length);
        w.Write(lod.Vertices.Length);
        w.Write(lod.Indices.Length);
        w.Write(lod.Sections.Length);
        foreach (var s in lod.Sections) { w.Write(s.MaterialIndex); w.Write((int) s.FirstIndex); w.Write((int) s.NumFaces); }
        if (moved != null && lod.Vertices.Any(v => v is SkinnedMeshVertex { Influences.Length: 0 })) problems.Add($"{key}: no bones to move");
        FVector Moved(T v, FVector from, bool place) => moved != null && v is SkinnedMeshVertex { Influences: { Length: > 0 } by }
            ? by.Aggregate(FVector.ZeroVector, (sum, i) => sum + (place ? moved[i.Bone].TransformPosition(from) : moved[i.Bone].TransformVector(from)) * i.Weight) / by.Sum(i => i.Weight) : from;
        void Three(FVector v) { w.Write((float) v.X); w.Write((float) v.Y); w.Write((float) v.Z); }
        foreach (var v in lod.Vertices) Three(Moved(v, v.Position, true));
        foreach (var v in lod.Vertices) Three(Moved(v, new FVector(v.Normal.X, v.Normal.Y, v.Normal.Z), false));
        foreach (var v in lod.Vertices) { Three(Moved(v, new FVector(v.Tangent.X, v.Tangent.Y, v.Tangent.Z), false)); w.Write((float) (v.Normal.W == 0 ? v.Tangent.W : v.Normal.W)); }
        foreach (var v in lod.Vertices) { w.Write(v.Uv.U); w.Write(v.Uv.V); }
        foreach (var set in lod.ExtraUvs) foreach (var uv in set) { w.Write(uv.U); w.Write(uv.V); }
        var colors = lod.VertexColors is { Length: > 0 } c && c[0].Colors.Length == lod.Vertices.Length ? c[0].Colors : null;
        for (var i = 0; i < lod.Vertices.Length; i++)
            if (colors != null) { w.Write(colors[i].B); w.Write(colors[i].G); w.Write(colors[i].R); w.Write(colors[i].A); }
            else w.Write(uint.MaxValue);
        foreach (var i in lod.Indices) w.Write(i);
    }
    return new MeshInfo(file, dto.Materials.Select(m => m.Material is { IsNull: false } p ? Material(p) : null).ToArray(),
        lods.Select(l => $"{(l.IsNanite ? "nanite " : "")}{l.Indices.Length / 3} at {l.ScreenSize:0.###}, {1 + l.ExtraUvs.Length} uv").ToArray());
}

// How far each point around a mesh is from it, as the game made it: "SFD1", bounds, two-sided, three sizes from large to small
// (blocks, filled blocks, scale, offset, range, start, length), then the smallest one's bytes and those of the others, each after their length.
string? WriteField(string key, UStaticMesh mesh)
{
    if (mesh.RenderData?.LODs is not { Length: > 0 } lods || lods[0].DistanceFieldData is not { } field || field.Mips[0].NumDistanceFieldBricks == 0) return null;
    var file = $"fields/{Safe(key)}.field";
    using var w = new BinaryWriter(File.Create($@"{folder}\{file}"));
    w.Write("SFD1"u8);
    foreach (var corner in new[] { field.LocalSpaceMeshBounds.Min, field.LocalSpaceMeshBounds.Max }) { w.Write((float) corner.X); w.Write((float) corner.Y); w.Write((float) corner.Z); }
    w.Write(field.bMostlyTwoSided ? 1 : 0);
    foreach (var m in field.Mips)
    {
        w.Write(m.IndirectionDimensions.X); w.Write(m.IndirectionDimensions.Y); w.Write(m.IndirectionDimensions.Z);
        w.Write(m.NumDistanceFieldBricks);
        foreach (var v in new[] { m.VolumeToVirtualUVScale, m.VolumeToVirtualUVAdd }) { w.Write((float) v.X); w.Write((float) v.Y); w.Write((float) v.Z); }
        w.Write((float) m.DistanceFieldToVolumeScaleBias.X); w.Write((float) m.DistanceFieldToVolumeScaleBias.Y);
        w.Write(m.BulkOffset); w.Write(m.BulkSize);
    }
    foreach (var bytes in new[] { field.AlwaysLoadedMip, field.StreamableMips.Data ?? [] }) { w.Write(bytes.Length); w.Write(bytes); }
    return file;
}

string? Material(FPackageIndex pointer)
{
    if (pointer.Load() is not UMaterialInterface material) return null;
    var key = material.GetPathName();
    materials.GetOrAdd(key, _ => new(() =>
    {
        try
        {
            var chain = new List<UUnrealMaterial>();
            for (UUnrealMaterial? m = material; m != null; m = (m as UMaterialInstance)?.Parent?.Load<UUnrealMaterial>()) chain.Add(m);
            var p = new CMaterialParams2();
            material.GetParams(p, EMaterialDepth.AllLayersNoRef);
            var last = chain[^1] as UMaterial;
            var (blend, sided, clip, shading) = (last?.BlendMode ?? EBlendMode.BLEND_Opaque, last?.TwoSided ?? false, last?.OpacityMaskClipValue ?? 0.333f, (last?.ShadingModel ?? EMaterialShadingModel.MSM_DefaultLit).ToString());
            foreach (var m in Enumerable.Reverse(chain).OfType<UMaterialInstance>())
                if (m.BasePropertyOverrides is { } o)
                {
                    if (o.bOverride_BlendMode) blend = o.BlendMode;
                    if (o.bOverride_TwoSided) sided = o.TwoSided;
                    if (o.bOverride_OpacityMaskClipValue) clip = o.OpacityMaskClipValue;
                }
            var found = new SortedDictionary<string, string>();
            foreach (var (name, loadable) in p.Textures)
                if (!name.StartsWith("PM_") && Loaded(loadable) is { } texture && Texture(texture) is { } t) found[name] = t;
            // Textures the graph samples without a parameter, in the order the shader binds them.
            var fixedTextures = last?.ReferencedTextures.Select(r => r != null && Loaded(r) is { } texture ? Texture(texture) : null).ToArray();
            return new MaterialInfo(chain.Select(c => c.GetPathName()).ToArray(), blend.ToString(), shading, last?.MaterialDomain.ToString() ?? "", last?.GetOrDefault<FName>("DecalBlendMode").Text ?? "None", sided, clip,
                new(p.Scalars.ToDictionary()), new(p.Colors.ToDictionary(c => c.Key, c => new[] { c.Value.R, c.Value.G, c.Value.B, c.Value.A })),
                new(p.Switches.ToDictionary()), found, fixedTextures);
        }
        catch (Exception e) { problems.Add($"{key}: {e.GetType().Name} {e.Message}"); return null; }
    }));
    _ = materials[key].Value;
    return key;
}

// Some materials name engine textures that the game leaves out.
static UTexture? Loaded(ILoadableObject pointer) { try { return pointer.Load() as UTexture; } catch (KeyNotFoundException) { return null; } }

string? Texture(UTexture texture)
{
    var key = texture.GetPathName();
    return textures.GetOrAdd(key, _ => new(() =>
    {
        try
        {
            var data = texture.PlatformData;
            if (data.Mips.Length == 0) { problems.Add($"{key}: no mips, virtual {data.VTData != null}"); return null; }
            var file = $"textures/{Safe(key)}.tex";
            var mips = data.Mips.Where(m => m.BulkData?.Data is { Length: > 0 }).ToArray();
            using var w = new BinaryWriter(File.Create($@"{folder}\{file}"));
            // "SFT1", mip count, then each mip's width, height, slices and bytes, as the graphics card takes them.
            w.Write("SFT1"u8);
            w.Write(mips.Length);
            foreach (var mip in mips) { w.Write(mip.SizeX); w.Write(mip.SizeY); w.Write(Math.Max(1, mip.SizeZ)); w.Write(mip.BulkData!.Data!.Length); w.Write(mip.BulkData.Data); }
            return new TextureInfo(file, texture.GetType().Name[1..], texture.Format.ToString(), mips[0].SizeX, mips[0].SizeY, (int) (data.PackedData & 0x1FFFFFFF), mips.Length,
                texture.SRGB, texture.CompressionSettings.ToString(), texture.GetTextureAddressX().ToString(), texture.GetTextureAddressY().ToString(), texture.Filter.ToString(), texture.LODGroup.ToString());
        }
        catch (Exception e) { problems.Add($"{key}: {e.GetType().Name} {e.Message}"); return null; }
    })).Value != null ? key : null;
}

static string Safe(string path)
{
    var name = path[(path.LastIndexOf('.') + 1)..];
    return $"{name}_{System.IO.Hashing.XxHash32.HashToUInt32(Encoding.UTF8.GetBytes(path)):x8}";
}

// Parts the game puts together as they are placed: their pieces and sizes, under the game's own property names.
void Assembly(UBlueprintGeneratedClass building, string name, SortedDictionary<string, object> entry)
{
    var elevator = Value<FPackageIndex>(building, "mElevatorSparseDataCDO")?.Load();
    var lift = Value<FPackageIndex>(building, "mConveyorLiftSparesDataCDO")?.Load();
    T? Find<T>(string key) => Value<T>(building, key) is { } own ? own : elevator != null && elevator.TryGetValue(out T a, key) ? a : lift != null && lift.TryGetValue(out T b, key) ? b : default;
    var pieces = new SortedDictionary<string, List<Draw>>();
    foreach (var key in new[] { "mMesh", "mBottomMesh", "mMidMesh", "mHalfMidMesh", "mTopMesh", "mBellowMesh", "mShelfMesh", "mCapMesh", "mWireMesh", "mLadderSegmentMesh", "mHeightSegment1m", "mHeightSegment4m" })
        if (Find<FPackageIndex>(key)?.Load() is UStaticMesh mesh) pieces[key] = Draws(name, [new Piece(mesh, FTransform.Identity, [], null)]);
    if (Value<FPackageIndex>(building, "mRailroadSignalSparesDataCDO")?.Load() is { } signal && signal.GetOrDefault<FPackageIndex?>("mLeftHandedMesh")?.Load() is UStaticMesh left)
        pieces["mLeftHandedMesh"] = Draws(name, [new Piece(left, signal.GetOrDefault("mLeftHandedTransform", FTransform.Identity), [], null)]);
    if (Find<FPackageIndex>("mElevatorCabinClass")?.Load() is UBlueprintGeneratedClass cabin) pieces["mElevatorCabinClass"] = Draws(name, Meshes(cabin));
    // A pipe's flow indicator is a building of its own, and the holder on a pipe support tilts apart from its pole.
    if (Find<FPackageIndex>("mFlowIndicatorClass")?.Load() is UBlueprintGeneratedClass indicator) pieces["mFlowIndicatorClass"] = Draws(name, Meshes(indicator));
    foreach (var (_, meshes) in Poles(building).Where(pole => pole.Meshes.Count > 1))
    {
        pieces["mPole" + pieces.Keys.Count(key => key.StartsWith("mPole"))] = Draws(name, meshes[..1]);
        pieces.TryAdd("mSupportMeshInstanceData", Draws(name, meshes[1..]));
    }
    if (pieces.Count > 0) entry["pieces"] = pieces;

    var numbers = new SortedDictionary<string, float>();
    foreach (var key in new[] { "mMeshLength", "mMeshHeight", "mMidMeshLength", "mClearanceThickness", "mMaxSegmentCount", "mElevation" })
        if (Find<float?>(key) is { } number) numbers[key] = number;
        else if (Find<int?>(key) is { } whole) numbers[key] = whole;
    foreach (var key in new[] { "mMidMeshRotation", "mEndCapRotation" })
        if (Find<FRotator?>(key) is { } turn) (numbers[key + ".Pitch"], numbers[key + ".Yaw"], numbers[key + ".Roll"]) = ((float) turn.Pitch, (float) turn.Yaw, (float) turn.Roll);
    if (Find<FVector?>("mEndCapTranslation") is { } shift) (numbers["mEndCapTranslation.X"], numbers["mEndCapTranslation.Y"], numbers["mEndCapTranslation.Z"]) = ((float) shift.X, (float) shift.Y, (float) shift.Z);
    if (numbers.Count > 0) entry["numbers"] = numbers;

    var sizes = Poles(building).Select(pole => new { height = pole.Height, draws = Draws(name, pole.Meshes) }).ToArray();
    if (sizes.Length > 0) entry["sizes"] = sizes;
}

// Every height of a pole. Pipe supports carry their holder on top, placed relative to the pole's height.
IEnumerable<(float Height, List<Piece> Meshes)> Poles(UBlueprintGeneratedClass building)
{
    var holder = Value<FStructFallback>(building, "mSupportMeshInstanceData");
    foreach (var size in Value<FStructFallback[]>(building, "mPoleVariations") ?? [])
    {
        if (size.GetOrDefault<FPackageIndex?>("StaticMesh")?.Load() is not UStaticMesh pole) continue;
        var height = size.GetOrDefault<float>("Height");
        List<Piece> found = [new(pole, FTransform.Identity, [], null)];
        if (holder?.GetOrDefault<FPackageIndex?>("StaticMesh")?.Load() is UStaticMesh top)
        {
            var at = holder.GetOrDefault("RelativeTransform", FTransform.Identity);
            at.Translation += new FVector(0, 0, height);
            found.Add(new(top, at, [], null));
        }
        yield return (height, found);
    }
}

// The value a class's defaults hold, looking up through the classes it extends.
T? Value<T>(UBlueprintGeneratedClass type, string name)
{
    for (var c = type; c != null; c = c.SuperStruct?.Load() as UBlueprintGeneratedClass)
        if (c.ClassDefaultObject?.Load() is { } defaults && defaults.TryGetValue(out T value, name)) return value;
    return default;
}

IEnumerable<Piece> Meshes(UBlueprintGeneratedClass building)
{
    // Belts, pipes and rails repeat one mesh along their length, which is listed under their pieces.
    if (Value<FPackageIndex>(building, "mMesh")?.Load() is UStaticMesh spline)
    {
        yield return new(spline, FTransform.Identity, [], null);
        yield break;
    }
    if (Value<FPackageIndex>(building, "mInstanceDataCDO")?.Load() is { } data)
        foreach (var instance in data.GetOrDefault<FStructFallback[]>("Instances", []))
            if (instance.GetOrDefault<FPackageIndex?>("StaticMesh")?.Load() is UStaticMesh mesh)
                yield return new(mesh, instance.GetOrDefault("RelativeTransform", FTransform.Identity), instance.GetOrDefault<FPackageIndex?[]>("OverridenMaterials", []), instance.GetOrDefault<float[]?>("DefaultPerInstanceCustomData"), instance.GetOrDefault("bCastDistanceFieldShadows", true));
    // Without a chosen size a pole is its shortest one and a ladder is one segment.
    if (Poles(building).FirstOrDefault().Meshes is { } shortest) foreach (var part in shortest) yield return part;
    if (Value<FPackageIndex>(building, "mLadderSegmentMesh")?.Load() is UStaticMesh rung) yield return new(rung, FTransform.Identity, [], null);
    using var actor = new BlueprintActorDto(building);
    foreach (var found in Walk(actor.RootComponent, FTransform.Identity, building)) yield return found;
    // Two parts get more pieces from their program once a player is near. The places are from there, as `script` shows it.
    (string Node, FTransform At)[] near = building.Name switch
    {
        "Build_Blender_C" => [("NODE_AddStaticMeshComponent-0", new(FQuat.Identity, new(-255.31197, -3.226013, 1220.1305), new(1, 1, 1))), ("NODE_AddStaticMeshComponent-1", new(FQuat.Identity, new(-255.31197, -3.226013, 1200), new(1, 1, 1)))],
        "Build_ConveyorMonitor_C" => [("NODE_AddStaticMeshComponent-0", new(FQuat.Identity, new(-4.612033, 0, 40.301327), new(1.370742, 1.847369, 1)))],
        _ => [],
    };
    foreach (var (node, at) in near)
    {
        var made = building.Owner!.GetExports().First(e => e.Name == node);
        if (made.GetOrDefault<FPackageIndex?>("StaticMesh")?.Load() is UStaticMesh mesh) yield return new(mesh, at, made.GetOrDefault<FPackageIndex?[]>("OverrideMaterials", []), null, false);
    }
}

// The lights that shine from the start, with every setting as the text that Unreal reads back.
List<object> Lamps(UBlueprintGeneratedClass building)
{
    var lamps = new List<object>();
    using var actor = new BlueprintActorDto(building);
    void Step(SceneComponentDto? c, FTransform parent)
    {
        if (c == null) return;
        var own = c.Transform;
        if (Inherited(building, c.Name, "RelativeLocation", out FVector location)) own.Translation = location;
        if (Inherited(building, c.Name, "RelativeRotation", out FRotator rotation)) own.Rotation = rotation.Quaternion();
        if (Inherited(building, c.Name, "RelativeScale3D", out FVector scale)) own.Scale3D = scale;
        var place = own * parent;
        var settings = new SortedDictionary<string, string>();
        void Learn(UObject from)
        {
            foreach (var tag in from.Properties)
            {
                var value = tag.Tag?.GenericValue;
                if (value is FScriptStruct { StructType: FColor color }) value = $"(R={color.R},G={color.G},B={color.B},A={color.A})";
                else if (value is FName name) value = name.Text[(name.Text.LastIndexOf(':') + 1)..];
                else if (value is not (float or double or int or bool)) continue;
                settings.TryAdd(tag.Name.Text, Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture)!);
            }
        }
        string? kind = null;
        for (var t = building; t != null; t = t.SuperStruct?.Load() as UBlueprintGeneratedClass)
            foreach (var e in t.Owner!.GetExports().Where(e => e.Name == c.Name || e.Name == c.Name + "_GEN_VARIABLE"))
            {
                Learn(e);
                var made = e.Class?.Load() as UBlueprintGeneratedClass;
                kind ??= made == null ? e.Class?.Name.Text : null;
                for (; made != null; made = made.SuperStruct?.Load() as UBlueprintGeneratedClass)
                {
                    if (made.ClassDefaultObject?.Load() is { } defaults) Learn(defaults);
                    if (made.SuperStruct?.Load() is not UBlueprintGeneratedClass) kind ??= made.SuperStruct?.Name;
                }
            }
        if (kind is "PointLightComponent" or "SpotLightComponent" or "RectLightComponent" && settings.GetValueOrDefault("bVisible") != "False")
        {
            foreach (var other in new[] { "Mobility", "bVisible" }) settings.Remove(other);
            lamps.Add(new { kind, at = Ten(place), settings });
        }
        foreach (var child in c.Children.Concat(c.AttachedActors.Select(a => a.RootComponent))) Step(child, place);
    }
    Step(actor.RootComponent, FTransform.Identity);
    return lamps;
}

// A component that a class changes only holds what is different, and the rest is in one of the classes above.
bool Inherited<T>(UBlueprintGeneratedClass building, string component, string name, out T value)
{
    for (var c = building; c != null; c = c.SuperStruct?.Load() as UBlueprintGeneratedClass)
        foreach (var own in c.Owner!.GetExports().Where(e => (e.Name == component || e.Name == component + "_GEN_VARIABLE") && (e.Outer?.Name.Text == c.Name || e.Outer?.Name.Text == c.ClassDefaultObject?.Name)))
            if (own.TryGetValue(out value, name)) return true;
    value = default!;
    return false;
}

// A light or a sign is a kind of component of its own, whose class has the mesh.
FPackageIndex? OfKind(UBlueprintGeneratedClass building, string component)
{
    for (var c = building; c != null; c = c.SuperStruct?.Load() as UBlueprintGeneratedClass)
        foreach (var own in c.Owner!.GetExports().Where(e => e.Name == component || e.Name == component + "_GEN_VARIABLE"))
            if (own.Class?.Load() is UBlueprintGeneratedClass kind) return Value<FPackageIndex>(kind, "StaticMesh");
    return null;
}

IEnumerable<Piece> Walk(SceneComponentDto? component, FTransform parent, UBlueprintGeneratedClass building)
{
    if (component == null) yield break;
    var own = component.Transform;
    if (Inherited(building, component.Name, "RelativeLocation", out FVector location)) own.Translation = location;
    if (Inherited(building, component.Name, "RelativeRotation", out FRotator rotation)) own.Rotation = rotation.Quaternion();
    if (Inherited(building, component.Name, "RelativeScale3D", out FVector scale)) own.Scale3D = scale;
    var place = own * parent;
    // Whether it keeps the sky's light from what is near it.
    var dims = !Inherited(building, component.Name, "bAffectDistanceFieldLighting", out bool affects) || affects;
    if (component is StaticMeshComponentDto { IsVisible: true } shown && shown.MeshPtr.Load() is UStaticMesh { Name: not "Cube" } mesh)
        foreach (var at in shown is InstancedStaticMeshComponentDto { Transforms.Length: > 0 } many ? many.Transforms.Select(t => t * place) : [place])
            // The player sets how far a lamp, a jump pad or the lever of a switch is tilted.
            yield return new(mesh, at, shown.OverrideMaterials, null, dims, component.Name.Contains("LightFixture") || component.Name is "LauncherMeshComponent" or "Handle");
    if (component.GetType() == typeof(SceneComponentDto) && !(Inherited(building, component.Name, "bVisible", out bool visible) && !visible)
        && (Inherited(building, component.Name, "StaticMesh", out FPackageIndex? above) || (above = OfKind(building, component.Name)) != null) && above?.Load() is UStaticMesh { Name: not "Cube" } inherited
        // Some are drawn as instances already.
        && Value<FPackageIndex>(building, "mInstanceDataCDO")?.Load()?.GetOrDefault<FStructFallback[]>("Instances", []).Any(i => i.GetOrDefault<FPackageIndex?>("StaticMesh")?.ResolvedObject?.GetPathName() == inherited.GetPathName()) != true)
        yield return new(inherited, place, Inherited(building, component.Name, "OverrideMaterials", out FPackageIndex?[] worn) ? worn : [], null, dims);
    // In its resting pose.
    if (component is SkeletalMeshComponentDto { IsVisible: true } moving && moving.MeshPtr.Load() is USkinnedAsset skinned) yield return new(skinned, place, moving.OverrideMaterials, null);
    foreach (var child in component.Children.Concat(component.AttachedActors.Select(a => a.RootComponent)))
        foreach (var found in Walk(child, place, building)) yield return found;
}

record struct Piece(UObject Mesh, FTransform At, FPackageIndex?[] Materials, float[]? Data, bool Dims = true, bool Turns = false);
record Draw([property: JsonProperty("mesh")] string Mesh, [property: JsonProperty("at")] float[] At, [property: JsonProperty("materials")] string?[]? Materials, [property: JsonProperty("data")] float[]? Data, [property: JsonProperty("dims")] bool? Dims, [property: JsonProperty("turns")] bool? Turns);
record MeshInfo([property: JsonProperty("file")] string File, [property: JsonProperty("slots")] string?[] Slots, [property: JsonProperty("lods")] string[] Lods, [property: JsonProperty("field")] string? Field = null);
record TextureInfo([property: JsonProperty("file")] string File, [property: JsonProperty("kind")] string Kind, [property: JsonProperty("format")] string Format, [property: JsonProperty("width")] int Width, [property: JsonProperty("height")] int Height,
    [property: JsonProperty("slices")] int Slices, [property: JsonProperty("mips")] int Mips, [property: JsonProperty("srgb")] bool Srgb, [property: JsonProperty("settings")] string Settings, [property: JsonProperty("x")] string X, [property: JsonProperty("y")] string Y,
    [property: JsonProperty("filter")] string Filter, [property: JsonProperty("group")] string Group);
record MaterialInfo([property: JsonProperty("chain")] string[] Chain, [property: JsonProperty("blend")] string Blend, [property: JsonProperty("shading")] string Shading, [property: JsonProperty("domain")] string Domain, [property: JsonProperty("decal")] string Decal,
    [property: JsonProperty("twoSided")] bool TwoSided, [property: JsonProperty("clip")] float Clip, [property: JsonProperty("numbers")] SortedDictionary<string, float> Numbers, [property: JsonProperty("colors")] SortedDictionary<string, float[]> Colors,
    [property: JsonProperty("switches")] SortedDictionary<string, bool> Switches, [property: JsonProperty("textures")] SortedDictionary<string, string> Textures, [property: JsonProperty("fixed")] string?[]? Fixed);
