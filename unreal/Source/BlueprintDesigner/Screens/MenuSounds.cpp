#include "MenuSounds.h"

#include "BuildSounds.h"
#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Framework/Application/SlateApplication.h"
#include "Framework/Application/SlateUser.h"
#include "Layout/WidgetPath.h"
#include "Misc/App.h"
#include "PlayKeys.h"

namespace
{
/** Where they are in the game: BPW_BuildMenu_* for the build menu and the customizer, and Widget_StandardButton. */
struct FButtonSounds
{
	const TCHAR *Over, *Click;
};

const FButtonSounds& SoundsOf(const SWidget& Button)
{
	static const FButtonSounds Item{TEXT("Play_UI_BuildMenu_Hover_Category"), TEXT("Play_UI_BuildMenu_Hover_Select_Finish")}, Tab{TEXT("Play_UI_BuildMenu_Hover_Radial"), TEXT("Play_UI_BuildMenu_Hover_Select")},
		Other{TEXT("Play_UI_MainMenu_MouseOver"), TEXT("Play_UI_MainMenu_Click")};
	const FString Tag = Button.GetTag().ToString();
	for (const TCHAR* Start : {TEXT("Part."), TEXT("Blueprint."), TEXT("Swatch."), TEXT("Material.")})
		if (Tag.StartsWith(Start)) return Item;
	return Tag.StartsWith(TEXT("Menu.")) ? Tab : Other;
}
}

TSharedPtr<SWidget> FMenuSounds::Button() const
{
	const TSharedPtr<FSlateUser> User = FSlateApplication::Get().GetCursorUser();
	if (!User || (Screens.HasPlayer() && !Screens.HasCursor())) return nullptr;
	const TArray<TWeakPtr<SWidget>>& Under = User->GetLastWidgetsUnderCursor().Widgets;
	for (int32 I = Under.Num() - 1; I >= 0; --I)
		if (const TSharedPtr<SWidget> Widget = Under[I].Pin(); Widget && Widget->GetType() == "SButton") return Widget->IsEnabled() ? Widget : nullptr;
	return nullptr;
}

void FMenuSounds::Tick()
{
	const FPlayKeys::FRing& Ring = Screens.PlayKeys->Ring();
	const FString Before = MoveTemp(Pointed);
	Pointed = !Ring.bOpen ? Screens.State().bSwitching ? Screens.Hands().Pick.Id : FString() : Ring.Slot == INDEX_NONE ? FString() : FString::FromInt(Ring.Slot);
	if (Pointed != Before && !Pointed.IsEmpty()) Play(TEXT("Play_UI_BuildMenu_Hover_Radial"));
	if (Ring.bOpen) return;

	const TSharedPtr<SWidget> Now = Button();
	const FName Tag = Now ? Now->GetTag() : NAME_None;
	// A list that is filled again has new buttons in the same places.
	if (Now && Now != Over && (Tag.IsNone() || Tag != OverTag)) Play(SoundsOf(*Now).Over);
	Over = Now;
	OverTag = Tag;
}

void FMenuSounds::Down()
{
	Pressed = Button();
}

void FMenuSounds::Up()
{
	const TSharedPtr<SWidget> Was = Pressed.Pin();
	Pressed.Reset();
	if (Was && Was == Button()) Play(SoundsOf(*Was).Click);
}

void FMenuSounds::Play(const TCHAR* Event)
{
	if (FApp::IsUnattended()) Heard.Add(Event);
	if (UBuildSounds* Sounds = Screens.GetPawn().GetWorld()->GetSubsystem<UBuildSounds>()) Sounds->Play(Event);
}
