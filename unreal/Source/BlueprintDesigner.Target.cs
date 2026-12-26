using UnrealBuildTool;

public class BlueprintDesignerTarget : TargetRules
{
	public BlueprintDesignerTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.Add("BlueprintDesigner");
	}
}
