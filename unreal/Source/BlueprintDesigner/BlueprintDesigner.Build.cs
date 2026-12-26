using UnrealBuildTool;

public class BlueprintDesigner : ModuleRules
{
	public BlueprintDesigner(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		// Compiled together, the files would clash over the names of their own helpers.
		bUseUnity = false;
		PrivateIncludePaths.Add(ModuleDirectory);
		PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "InputCore" });
		PrivateDependencyModuleNames.AddRange(new[] { "ApplicationCore", "AudioMixer", "ImageCore", "Json", "JsonUtilities", "MeshDescription", "ProceduralMeshComponent", "RHI", "RenderCore", "Slate", "SlateCore", "StaticMeshDescription", "UMG" });
		PublicSystemLibraries.AddRange(new[] { "comdlg32.lib", "shell32.lib", "ole32.lib" });
	}
}
