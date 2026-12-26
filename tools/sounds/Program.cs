// Exports Satisfactory's sounds for the Unreal version of the designer. The game's folder is only read.
// The output is the game developer's work. Keep it on this PC.
//   wem <folder> <event>...   the encoded sounds of events, one folder for each event
//   built <event>...         which parts mention any of the events, or come from one that does
//   media <folder> <number>...  sounds by their number
//   physical <file>           the physical materials of models
//   hirc <bank>...            sound banks as JSON
//   bank <event>...           the sound bank of events as JSON, with volumes and switches
//   uses <text>...            which packages mention any of the texts
using CUE4Parse.Compression;using CUE4Parse.FileProvider;using CUE4Parse.MappingsProvider.Usmap;using CUE4Parse.UE4.Assets.Exports.Wwise;using CUE4Parse.UE4.Versions;using CUE4Parse.UE4.Wwise;using Newtonsoft.Json;using System.Text;
string Need(string name) => Environment.GetEnvironmentVariable(name) ?? throw new Exception($"Set {name}. README.md says what it is.");
string root = Need("SATISFACTORY_MODELS"), paks = Path.Combine(Need("SATISFACTORY_GAME"), "FactoryGame", "Content", "Paks");
await OodleHelper.InitializeAsync(root + @"\export\.data\oodle-data-shared.dll");
await ZlibHelper.InitializeAsync(root + @"\export\.data\zlib-ng2.dll");
var provider = new DefaultFileProvider(paks, SearchOption.TopDirectoryOnly, new VersionContainer(EGame.GAME_UE5_6)) { MappingsContainer = new FileUsmapTypeMappingsProvider(root + @"\FactoryGame-fixed.usmap") };
provider.Initialize(); provider.Mount(); provider.PostMount();
UAkAudioEvent Event(string name) => provider.LoadPackage(provider.Files.Values.First(f => f.Extension == "uasset" && f.NameWithoutExtension == name && f.Path.Contains("WwiseAudio"))).GetExports().OfType<UAkAudioEvent>().First();
switch (args[0])
{
    case "wem":
        var wwise = new WwiseProvider(provider, paks);
        foreach (var name in args.Skip(2))
        {
            var sounds = wwise.ExtractAudioEventSounds(Event(name));
            var folder = Path.Combine(args[1], name); Directory.CreateDirectory(folder);
            foreach (var s in sounds) File.WriteAllBytes(Path.Combine(folder, Path.GetFileName(s.OutputPath) + "." + s.Extension.ToLowerInvariant()), s.GetData());
            Console.WriteLine($"{name}: {sounds.Count}");
        }
        break;
    case "built": // the sound that a part makes when it is built, for parts with another than the usual one
        var own = args.Skip(1).ToArray();
        foreach (var f in provider.Files.Values.Where(f => f.Extension == "uasset" && f.Name.StartsWith("Build_")))
        {
            var c = provider.LoadPackage(f).GetExports().OfType<CUE4Parse.UE4.Objects.Engine.UBlueprintGeneratedClass>().FirstOrDefault();
            if (c == null) continue;
            var path = c.GetPathName();
            for (CUE4Parse.UE4.Objects.UObject.UStruct? at = c; at is CUE4Parse.UE4.Objects.Engine.UBlueprintGeneratedClass; at = at.SuperStruct?.Load<CUE4Parse.UE4.Objects.UObject.UStruct>())
            {
                var data = provider.Files.Values.First(x => x.Extension == "uasset" && x.NameWithoutExtension == at.Owner!.Name.Split('/').Last()).Read();
                var name = own.FirstOrDefault(o => data.AsSpan().IndexOf(Encoding.ASCII.GetBytes(o)) >= 0);
                if (name == null) continue;
                Console.WriteLine($"{path} {name}"); break;
            }
        }
        break;
    case "physical": // the physical material of models, from a file with a path on each line: the body's, then those of its materials
        foreach (var path in File.ReadLines(args[1]))
        {
            string Of(CUE4Parse.UE4.Assets.Exports.UObject? o)
            {
                for (var at = o; at != null; at = at.GetOrDefault<CUE4Parse.UE4.Assets.Exports.UObject?>("Parent"))
                    if (at.GetOrDefault<CUE4Parse.UE4.Objects.UObject.FPackageIndex?>("PhysMaterial") is { IsNull: false } found) return found.Name;
                return "-";
            }
            try
            {
                var mesh = provider.LoadPackageObject<CUE4Parse.UE4.Assets.Exports.StaticMesh.UStaticMesh>(path);
                Console.WriteLine($"{path} {Of(mesh.BodySetup.Load())} {string.Join(",", mesh.Materials.Select(m => Of(m?.Load())))}");
            }
            catch (Exception e) { Console.WriteLine($"{path} ? {e.GetType().Name}"); }
        }
        break;
    case "media": // sounds by their number, as .wem files
        foreach (var f in provider.Files.Values.Where(f => f.Extension == "wem" && args.Skip(2).Contains(f.NameWithoutExtension)))
            File.WriteAllBytes(Path.Combine(args[1], f.NameWithoutExtension + ".wem"), f.Read());
        break;
    case "hirc": // a .bnk file as JSON
        foreach (var f in provider.Files.Values.Where(f => f.Extension == "bnk" && args.Skip(1).Contains(f.NameWithoutExtension)))
            Console.WriteLine(JsonConvert.SerializeObject(new WwiseReader(new FWwiseArchive(f.NameWithoutExtension, f.Read()), new WwiseGameFileSource(f)), Formatting.Indented));
        break;
    case "bank":
        foreach (var name in args.Skip(1)) Console.WriteLine(JsonConvert.SerializeObject(Event(name), Formatting.Indented));
        break;
    case "uses":
        var words = args.Skip(1).Select(a => Encoding.ASCII.GetBytes(a)).ToArray();
        Parallel.ForEach(provider.Files.Values.Where(f => f.Extension is "uasset" or "umap" && !f.Path.Contains("WwiseAudio")), f =>
        {
            byte[] data; try { data = f.Read(); } catch { return; }
            var found = args.Skip(1).Where((_, i) => data.AsSpan().IndexOf(words[i]) >= 0).ToArray();
            if (found.Length > 0) lock (paks) Console.WriteLine($"{f.Path}: {string.Join(", ", found)}");
        });
        break;
}
