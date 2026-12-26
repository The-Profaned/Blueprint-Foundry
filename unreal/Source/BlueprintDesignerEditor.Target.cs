using UnrealBuildTool;

public class BlueprintDesignerEditorTarget : TargetRules
{
	public BlueprintDesignerEditorTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Editor;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.Add("BlueprintDesigner");
	}
}
