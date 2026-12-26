#include "PlaySettings.h"

#include "Misc/App.h"
#include "Misc/CommandLine.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"

namespace
{
const TCHAR* const Section = TEXT("BlueprintDesigner.Play");

struct FReader
{
	void operator()(const TCHAR* Name, double& Value) const { GConfig->GetDouble(Section, Name, Value, GGameUserSettingsIni); }
	void operator()(const TCHAR* Name, bool& bValue) const { GConfig->GetBool(Section, Name, bValue, GGameUserSettingsIni); }
	void operator()(const TCHAR* Name, int32& Value) const { GConfig->GetInt(Section, Name, Value, GGameUserSettingsIni); }
	void operator()(const TCHAR* Name, FLinearColor& Value) const
	{
		FString Words;
		FLinearColor Read;
		if (GConfig->GetString(Section, Name, Words, GGameUserSettingsIni) && Read.InitFromString(Words)) Value = Read;
	}
	/** Such as "Q=J,X=Ctrl+Q". */
	template <typename WhatType, typename KeyType> void operator()(const TCHAR* Name, TMap<WhatType, KeyType>& Value) const
	{
		FString Words;
		TArray<FString> Pairs;
		GConfig->GetString(Section, Name, Words, GGameUserSettingsIni);
		Words.ParseIntoArray(Pairs, TEXT(","));
		for (const FString& Pair : Pairs)
		{
			FString Usual, Chosen;
			if (!Pair.Split(TEXT("="), &Usual, &Chosen)) continue;
			if (const FInputChord To = FPlaySettings::ToChord(Chosen); To.Key.IsValid()) Take(Value, WhatType(*Usual), To);
		}
	}
	static void Take(TMap<FKey, FInputChord>& Value, const FKey& Usual, const FInputChord& To) { Value.Add(Usual, To); }
	static void Take(TMap<FName, FKey>& Value, const FName& Action, const FInputChord& To) { Value.Add(Action, To.Key); }
};

struct FWriter
{
	void operator()(const TCHAR* Name, double Value) const { GConfig->SetDouble(Section, Name, Value, GGameUserSettingsIni); }
	void operator()(const TCHAR* Name, bool bValue) const { GConfig->SetBool(Section, Name, bValue, GGameUserSettingsIni); }
	void operator()(const TCHAR* Name, int32 Value) const { GConfig->SetInt(Section, Name, Value, GGameUserSettingsIni); }
	void operator()(const TCHAR* Name, const FLinearColor& Value) const { GConfig->SetString(Section, Name, *Value.ToString(), GGameUserSettingsIni); }
	template <typename WhatType, typename KeyType> void operator()(const TCHAR* Name, const TMap<WhatType, KeyType>& Value) const
	{
		GConfig->SetString(Section, Name, *FString::JoinBy(Value, TEXT(","), [](const TPair<WhatType, KeyType>& Pair) { return Pair.Key.ToString() + TEXT("=") + FPlaySettings::ToWords(Pair.Value); }), GGameUserSettingsIni);
	}
};
}

const FKey Shortcuts::NextRow(TEXT("NextRow")), Shortcuts::RowBefore(TEXT("RowBefore")), Shortcuts::Fly(TEXT("Fly")), Shortcuts::Copy(TEXT("Copy")), Shortcuts::Paste(TEXT("Paste")),
	Shortcuts::SelectAll(TEXT("SelectAll")), Shortcuts::Duplicate(TEXT("Duplicate")), Shortcuts::Undo(TEXT("Undo")), Shortcuts::Redo(TEXT("Redo")), Shortcuts::Save(TEXT("Save"));

FString FPlaySettings::ToWords(const FInputChord& Chord)
{
	return FString(Chord.bCtrl ? TEXT("Ctrl+") : TEXT("")) + (Chord.bAlt ? TEXT("Alt+") : TEXT("")) + (Chord.bShift ? TEXT("Shift+") : TEXT("")) + Chord.Key.ToString();
}

FInputChord FPlaySettings::ToChord(const FString& Words)
{
	TArray<FString> Parts;
	Words.ParseIntoArray(Parts, TEXT("+"));
	return Parts.IsEmpty() ? FInputChord() : FInputChord(FKey(*Parts.Last()), Parts.Contains(TEXT("Shift")), Parts.Contains(TEXT("Ctrl")), Parts.Contains(TEXT("Alt")), false);
}

template <typename DoType> void FPlaySettings::Each(DoType&& Do)
{
	Do(TEXT("Mouse"), Mouse);
	Do(TEXT("FieldOfView"), FieldOfView);
	Do(TEXT("InvertLook"), bInvertLook);
	Do(TEXT("HoldToSprint"), bHoldToSprint);
	Do(TEXT("HoldToCrouch"), bHoldToCrouch);
	Do(TEXT("ShowClearance"), bShowClearance);
	Do(TEXT("OneClickBuild"), bOneClickBuild);
	Do(TEXT("ClearanceSeparation"), bClearanceSeparation);
	Do(TEXT("HologramFacing"), HologramFacing);
	Do(TEXT("HologramOffset"), HologramOffset);
	Do(TEXT("HotbarUpIsNext"), bHotbarUpIsNext);
	Do(TEXT("SampleSettings"), bSampleSettings);
	Do(TEXT("SampleColors"), bSampleColors);
	Do(TEXT("Fits"), Fits);
	Do(TEXT("Overlaps"), Overlaps);
	Do(TEXT("Blocked"), Blocked);
	Do(TEXT("Dismantle"), Dismantle);
	Do(TEXT("Keys"), Keys);
	Do(TEXT("Buttons"), Buttons);
	Do(TEXT("Volume"), Volume);
	Do(TEXT("Rumble"), bRumble);
	Do(TEXT("RumbleStrength"), RumbleStrength);
	Do(TEXT("LookX"), LookX);
	Do(TEXT("LookY"), LookY);
	Do(TEXT("MoveX"), MoveX);
	Do(TEXT("MoveY"), MoveY);
	Do(TEXT("LookQuiet"), LookQuiet);
	Do(TEXT("MoveQuiet"), MoveQuiet);
	Do(TEXT("InvertLookX"), bInvertLookX);
	Do(TEXT("InvertLookY"), bInvertLookY);
	Do(TEXT("InvertMoveX"), bInvertMoveX);
	Do(TEXT("InvertMoveY"), bInvertMoveY);
	Do(TEXT("HoldToSnap"), bHoldToSnap);
	Do(TEXT("RememberSnapping"), bRememberSnapping);
	Do(TEXT("TiltWithControl"), bTiltWithControl);
	Do(TEXT("SouthPaw"), bSouthPaw);
	Do(TEXT("SwapSelect"), bSwapSelect);
	Do(TEXT("EndSprint"), bEndSprint);
	Do(TEXT("PlayStation"), bPlayStation);
	Do(TEXT("LeavesPad"), bLeavesPad);
	Do(TEXT("HudSize"), HudSize);
	Do(TEXT("TipSize"), TipSize);
	Do(TEXT("Backdrop"), Backdrop);
	Do(TEXT("HighContrast"), bHighContrast);
	Do(TEXT("SmallCost"), bSmallCost);
	Do(TEXT("NamesInWheels"), bNamesInWheels);
}

bool FPlaySettings::AreKept()
{
	if (!FApp::IsUnattended()) return true;
	FString Own;
	const FConfigBranch* Used = GConfig->FindBranch(TEXT("GameUserSettings"), FString());
	return FParse::Value(FCommandLine::Get(), TEXT("GameUserSettingsINI="), Own) && Used && FPaths::IsSamePath(Used->IniPath, Own);
}

FPlaySettings& FPlaySettings::Get()
{
	static FPlaySettings Now = []
	{
		for (const FKey& Each : {Shortcuts::NextRow, Shortcuts::RowBefore, Shortcuts::Fly, Shortcuts::Copy, Shortcuts::Paste, Shortcuts::SelectAll, Shortcuts::Duplicate, Shortcuts::Undo, Shortcuts::Redo, Shortcuts::Save})
			EKeys::AddKey(FKeyDetails(Each, FText::FromName(Each.GetFName())));
		FPlaySettings Read;
		if (AreKept()) Read.Each(FReader());
		Read.Mouse = FMath::Clamp(Read.Mouse, LeastMouse, MostMouse);
		Read.FieldOfView = FMath::Clamp(Read.FieldOfView, LeastView, MostView);
		Read.Volume = FMath::Clamp(Read.Volume, 0.0, 100.0);
		Read.RumbleStrength = FMath::Clamp(Read.RumbleStrength, 0.0, MostRumble);
		for (double* Each : {&Read.LookX, &Read.LookY, &Read.MoveX, &Read.MoveY}) *Each = FMath::Clamp(*Each, LeastStick, MostStick);
		for (double* Each : {&Read.HudSize, &Read.TipSize}) *Each = FMath::Clamp(*Each, LeastSize, MostSize);
		Read.Backdrop = FMath::Clamp(Read.Backdrop, 0.0, 10.0);
		for (double* Each : {&Read.LookQuiet, &Read.MoveQuiet}) *Each = FMath::Clamp(*Each, 0.0, MostStick);
		return Read;
	}();
	return Now;
}

void FPlaySettings::Save()
{
	if (!AreKept()) return;
	Each(FWriter());
	GConfig->Flush(false, GGameUserSettingsIni);
}

float FPlaySettings::MouseSpeed() const
{
	// What the game's slider stands for, from its class data.
	const auto Turn = [](double Slider) { return FMath::GetMappedRangeValueUnclamped(FVector2D(LeastMouse, MostMouse), FVector2D(0.001, 0.2), Slider); };
	return Turn(Mouse) / Turn(4);
}

// What the game's sliders stand for, from its settings.
FVector2D FPlaySettings::LookSpeed() const
{
	const auto Turn = [](double Slider) { return FMath::GetMappedRangeValueUnclamped(FVector2D(LeastStick, MostStick), FVector2D(0.1, 4), Slider); };
	return FVector2D(Turn(LookX) * (bInvertLookX ? -1 : 1), Turn(LookY) * (bInvertLookY ? -1 : 1)) / Turn(5);
}

FVector2D FPlaySettings::MoveSpeed() const
{
	const auto Walk = [](double Slider) { return FMath::GetMappedRangeValueUnclamped(FVector2D(LeastStick, MostStick), FVector2D(0.1, 1), Slider); };
	return FVector2D(Walk(MoveX) * (bInvertMoveX ? -1 : 1), Walk(MoveY) * (bInvertMoveY ? -1 : 1));
}

float FPlaySettings::Scale(double Slider)
{
	const auto Size = [](double At) { return FMath::GetMappedRangeValueUnclamped(FVector2D(LeastSize, MostSize), FVector2D(0.2, 2), At); };
	return Size(Slider) / Size(4.5);
}

double FPlaySettings::Quiet(double Slider)
{
	return FMath::GetMappedRangeValueUnclamped(FVector2D(0, MostStick), FVector2D(0.01, 0.99), Slider);
}
