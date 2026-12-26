#include "SBlueprintScreens.h"

#include "DesignerScreens.h"
#include "GameFramework/GameUserSettings.h"
#include "DesignerPawn.h"
#include "ModelsFolder.h"
#include "PartView.h"
#include "PlayKeys.h"
#include "SBlueprintPieces.h"
#include "SPickers.h"
#include "Widgets/Input/SSlider.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/Layout/SWrapBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"

namespace
{
UGameUserSettings& Settings() { return *UGameUserSettings::GetGameUserSettings(); }

/** Unreal reads the same file by itself at the next start. */
void Use(TFunctionRef<void(UGameUserSettings&)> Change, bool bWindow = false)
{
	Change(Settings());
	if (bWindow) Settings().ApplyResolutionSettings(false);
	Settings().ApplyNonResolutionSettings();
	if (FPlaySettings::AreKept()) Settings().SaveSettings();
}

void UseWindow(bool bFull)
{
	Use([bFull](UGameUserSettings& To)
	{
		const FIntPoint Desktop = To.GetDesktopResolution();
		To.SetFullscreenMode(bFull ? EWindowMode::WindowedFullscreen : EWindowMode::Windowed);
		To.SetScreenResolution(bFull ? Desktop : Desktop * 3 / 4);
	}, true);
}

SVerticalBox::FSlot::FSlotArguments Row(const TCHAR* Name, const TCHAR* About, const TArray<TSharedRef<SWidget>>& Choices)
{
	const TSharedRef<SWrapBox> Line = SNew(SWrapBox).UseAllottedSize(true);
	for (const TSharedRef<SWidget>& Choice : Choices) Line->AddSlot().Padding(0, 0, 8, 8) [ Choice ];
	return MoveTemp(SVerticalBox::Slot().AutoHeight().Padding(0, 20, 0, 0)
	[
		SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight() [ Ui::Label(FText::FromString(Name), Ui::Heading, Ui::Text, true) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 4, 0, 8) [ Ui::Label(FText::FromString(About), Ui::Body, Ui::Muted) ]
		+ SVerticalBox::Slot().AutoHeight() [ Line ]
	]);
}

/** A setting that means nothing while another one is on. It keeps its room, so that the rest doesn't move. */
SVerticalBox::FSlot::FSlotArguments Unless(bool FPlaySettings::* Other, SVerticalBox::FSlot::FSlotArguments&& Its)
{
	return MoveTemp(SVerticalBox::Slot().AutoHeight()
	[
		SNew(SVerticalBox).Visibility_Lambda([Other] { return FPlaySettings::Get().*Other ? EVisibility::Hidden : EVisibility::Visible; })
		+ MoveTemp(Its)
	]);
}

/** Turns a setting on and off. */
TSharedRef<SWidget> Switch(const TCHAR* Name, const TCHAR* Called, bool FPlaySettings::* Which)
{
	return Pieces::Choice(FText::FromString(Name), Called, [Which] { return FPlaySettings::Get().*Which; }, [Which]
	{
		FPlaySettings::Get().*Which ^= true;
		FPlaySettings::Get().Save();
	});
}

/** One of the values that a setting can have. */
template <typename Type> TSharedRef<SWidget> Value(const TCHAR* Name, const TCHAR* Called, Type FPlaySettings::* Which, Type To)
{
	return Pieces::Choice(FText::FromString(Name), Called, [Which, To] { return FPlaySettings::Get().*Which == To; }, [Which, To]
	{
		FPlaySettings::Get().*Which = To;
		FPlaySettings::Get().Save();
	});
}

TSharedRef<SWidget> Beside(const TSharedRef<SWidget>& Left, const TSharedRef<SWidget>& Right)
{
	return SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().FillWidth(1).Padding(0, 0, 40, 0) [ Left ]
		+ SHorizontalBox::Slot().FillWidth(1) [ Right ];
}
}

void SOptionsScreen::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	Models = Screens->GetPawn().GetParts().ModelsFolder;
	if (Models.IsEmpty()) Models = TEXT("No folder with exported models was found, so parts are plain shapes.");
	const TSharedRef<SHorizontalBox> Tabs = SNew(SHorizontalBox);
	const TSharedRef<SOverlay> Pages = SNew(SOverlay);
	const auto Add = [&](const TCHAR* Name, const TSharedRef<SWidget>& Content)
	{
		const int32 I = Pages->GetNumWidgets();
		Tabs->AddSlot().AutoWidth().Padding(0, 0, 8, 0)
		[ Pieces::Choice(FText::FromString(Name), FName(*FString::Printf(TEXT("Options.Page.%d"), I)), [this, I] { return Page == I; }, [this, I] { Page = I; }) ];
		Pages->AddSlot() [ SNew(SBox).Visibility_Lambda([this, I] { return Page == I ? EVisibility::Visible : EVisibility::Collapsed; }) [ Content ] ];
	};
	Add(TEXT("Program"), Program());
	Add(TEXT("Controls"), Controls());
	Add(TEXT("Building"), Building());
	Add(TEXT("Keys"), Keys());
	Add(TEXT("Controller"), Controller());
	Add(TEXT("Buttons"), Buttons());
	Add(TEXT("Screen"), OnScreen());
	ChildSlot
	[
		SNew(SBorder).BorderImage(Pieces::Fill()).BorderBackgroundColor(Ui::Shade).HAlign(HAlign_Center).VAlign(VAlign_Center)
		[
			// As high as the longest page needs, so that the tabs stay where they are.
			SNew(SBox).WidthOverride(1160).HeightOverride(692)
			[
				Pieces::Panel(SNew(SVerticalBox)
					+ SVerticalBox::Slot().AutoHeight()
					[
						SNew(SHorizontalBox)
						+ SHorizontalBox::Slot().FillWidth(1) [ Ui::Label(INVTEXT("Settings"), Ui::Title, Ui::Text, true) ]
						+ SHorizontalBox::Slot().AutoWidth() [ Pieces::Button(INVTEXT("Back"), Ui::MainButton(), "Options.Back", [this] { Escape(); }) ]
					]
					+ SVerticalBox::Slot().AutoHeight().Padding(0, 16, 0, 0) [ Tabs ]
					+ SVerticalBox::Slot().FillHeight(1) [ Pages ])
			]
		]
	];
}

TSharedRef<SWidget> SOptionsScreen::Program()
{
	const auto Window = [](const TCHAR* Name, bool bFull)
	{
		return Pieces::Choice(FText::FromString(Name), bFull ? "Options.Window.Full" : "Options.Window.Window",
			[bFull] { return (Settings().GetFullscreenMode() != EWindowMode::Windowed) == bFull; }, [bFull] { UseWindow(bFull); });
	};
	const auto Detail = [](const TCHAR* Name, int32 Level)
	{
		return Pieces::Choice(FText::FromString(Name), FName(*FString::Printf(TEXT("Options.Detail.%d"), Level)),
			// The overall level isn't known at the first start, when the sharpness is still the engine's own choice. The rest goes together.
			[Level] { return FMath::Min(Settings().GetShadowQuality(), 3) == Level; },
			[Level] { Use([Level](UGameUserSettings& To) { To.SetOverallScalabilityLevel(Level); }); });
	};
	const auto Limit = [](const TCHAR* Name, int32 Frames)
	{
		return Pieces::Choice(FText::FromString(Name), FName(*FString::Printf(TEXT("Options.Limit.%d"), Frames)),
			[Frames] { return FMath::RoundToInt(Settings().GetFrameRateLimit()) == Frames; },
			[Frames] { Use([Frames](UGameUserSettings& To) { To.SetFrameRateLimit(Frames); }); });
	};
	const auto Sync = [](const TCHAR* Name, bool bOn)
	{
		return Pieces::Choice(FText::FromString(Name), bOn ? "Options.Sync.On" : "Options.Sync.Off",
			[bOn] { return Settings().IsVSyncEnabled() == bOn; }, [bOn] { Use([bOn](UGameUserSettings& To) { To.SetVSyncEnabled(bOn); }); });
	};

	return Beside(SNew(SVerticalBox)
		+ Row(TEXT("Window"), TEXT("A window can be dragged to any size."), {Window(TEXT("Full screen"), true), Window(TEXT("Window"), false)})
		+ Row(TEXT("Detail"), TEXT("Shadows, light and textures. Choose less if the picture isn't smooth."), {Detail(TEXT("Low"), 0), Detail(TEXT("Medium"), 1), Detail(TEXT("High"), 2), Detail(TEXT("Highest"), 3)})
		+ Row(TEXT("Pictures per second"), TEXT("A limit keeps the PC cooler and quieter."), {Limit(TEXT("30"), 30), Limit(TEXT("60"), 60), Limit(TEXT("120"), 120), Limit(TEXT("No limit"), 0)})
		+ Row(TEXT("Wait for the monitor"), TEXT("Stops the picture from tearing when you turn (V-Sync)."), {Sync(TEXT("On"), true), Sync(TEXT("Off"), false)}),
		SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 20, 0, 0) [ Ui::Label(INVTEXT("Models"), Ui::Heading, Ui::Text, true) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 4, 0, 8)
		[ Ui::Label(TAttribute<FText>::CreateLambda([this] { return FText::FromString(Models); }), Ui::Body, Ui::Muted) ]
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Left)
		[
			Pieces::Button(INVTEXT("Choose another folder"), Ui::Button(), "Options.Models", [this]
			{
				const FString Folder = ChooseModelsFolder();
				Models = Folder.IsEmpty() ? TEXT("Nothing changed. The right folder has parts.json in it.") : FString::Printf(TEXT("%s is used from the next start."), *Folder);
			})
		]
		+ Row(TEXT("Volume"), TEXT("Of all sounds, in percent."), {Amount("Options.Volume", 0, 100, 1, &FPlaySettings::Volume)}));
}

TSharedRef<SWidget> SOptionsScreen::Controls()
{
	const auto Rows = [](const TCHAR* Name, const TCHAR* Called, bool bUpIsNext)
	{
		return Pieces::Choice(FText::FromString(Name), Called, [bUpIsNext] { return FPlaySettings::Get().bHotbarUpIsNext == bUpIsNext; }, [bUpIsNext] { FPlayKeys::TurnRows(bUpIsNext); });
	};
	return Beside(SNew(SVerticalBox)
		+ Row(TEXT("Mouse sensitivity"), TEXT("How fast you turn. The game's own is 4."), {Amount("Options.Mouse", FPlaySettings::LeastMouse, FPlaySettings::MostMouse, 0.1, &FPlaySettings::Mouse)})
		+ Row(TEXT("Field of view"), TEXT("How much you see at once, in degrees. The game's own is 90."), {Amount("Options.View", FPlaySettings::LeastView, FPlaySettings::MostView, 1, &FPlaySettings::FieldOfView)})
		+ Row(TEXT("Looking up"), TEXT("Which way the mouse moves for it."), {Value(TEXT("Mouse forward"), TEXT("Options.Invert.0"), &FPlaySettings::bInvertLook, false), Value(TEXT("Mouse back"), TEXT("Options.Invert.1"), &FPlaySettings::bInvertLook, true)})
		+ Row(TEXT("Tilt pipe supports"), TEXT("By looking up or down after the first click. The other way sets the height."), {Value(TEXT("With Ctrl"), TEXT("Options.Tilt.1"), &FPlaySettings::bTiltWithControl, true), Value(TEXT("Without Ctrl"), TEXT("Options.Tilt.0"), &FPlaySettings::bTiltWithControl, false)}),
		SNew(SVerticalBox)
		+ Row(TEXT("Sprint"), TEXT("What its key does."), {Value(TEXT("While held"), TEXT("Options.Sprint.1"), &FPlaySettings::bHoldToSprint, true), Value(TEXT("On and off"), TEXT("Options.Sprint.0"), &FPlaySettings::bHoldToSprint, false)})
		+ Row(TEXT("Crouch"), TEXT("What its key does."), {Value(TEXT("While held"), TEXT("Options.Crouch.1"), &FPlaySettings::bHoldToCrouch, true), Value(TEXT("On and off"), TEXT("Options.Crouch.0"), &FPlaySettings::bHoldToCrouch, false)})
		+ Row(TEXT("Hotbar rows"), TEXT("Where Alt with the mouse wheel up goes."), {Rows(TEXT("Next row"), TEXT("Options.Rows.1"), true), Rows(TEXT("Row before"), TEXT("Options.Rows.0"), false)})
		+ Unless(&FPlaySettings::bHoldToSprint, Row(TEXT("Sprint, once it is on"), TEXT("When it ends."), {Value(TEXT("When you press it again"), TEXT("Options.EndSprint.0"), &FPlaySettings::bEndSprint, false), Value(TEXT("Also when you stop"), TEXT("Options.EndSprint.1"), &FPlaySettings::bEndSprint, true)})));
}

/** What keys or buttons do, in two columns, with what came of the last change above them. */
template <typename Type> TSharedRef<SWidget> SOptionsScreen::Changes(const FString& Called, TConstArrayView<Type> All, TArray<FStringView> Left, TArray<FStringView> Right, TFunction<FText()> Said, TFunction<bool()> IsAnyChanged, TFunction<void()> Reset)
{
	const auto Column = [&](const TArray<FStringView>& Names)
	{
		const TSharedRef<SVerticalBox> Rows = SNew(SVerticalBox);
		for (const FStringView Name : Names)
		{
			Rows->AddSlot().AutoHeight().Padding(0, 16, 0, 4) [ Ui::Label(FText::FromStringView(Name), Ui::Heading, Ui::Text, true) ];
			for (const Type& Action : All)
				if (Name == Action.Group) Rows->AddSlot().AutoHeight().Padding(0, 2) [ ChangeRow(Action) ];
		}
		return Rows;
	};
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 20, 0, 0)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center)
			[
				SNew(STextBlock).Tag(FName(Called + TEXT("sSaid"))).Font(Ui::Font()).ColorAndOpacity(Ui::Muted).AutoWrapText(true).Text_Lambda([Said] { return Said(); })
			]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(16, 0, 0, 0)
			[
				// It keeps its room, so that the list doesn't move.
				SNew(SBox).Visibility_Lambda([IsAnyChanged] { return IsAnyChanged() ? EVisibility::Visible : EVisibility::Hidden; })
				[
					Pieces::Button(INVTEXT("Reset all"), Ui::Button(), FName(Called + TEXT("sReset")), Reset)
				]
			]
		]
		+ SVerticalBox::Slot().FillHeight(1).Padding(0, 4, 0, 0)
		[
			SNew(SScrollBox).Tag(FName(Called + TEXT("s"))).ScrollBarStyle(&Ui::ScrollBar())
			+ SScrollBox::Slot().Padding(0, 0, 12, 0) [ Beside(Column(Left), Column(Right)) ]
		];
}

TSharedRef<SWidget> SOptionsScreen::Keys()
{
	return Changes(TEXT("Options.Key"), FPlayKeys::Actions(), {TEXT("Building")}, {TEXT("Hotbar"), TEXT("Moving"), TEXT("Selecting"), TEXT("Program")},
		[this] { return Screens->PlayKeys->Said(); }, [] { return FPlayKeys::IsAnyChanged(); }, [this] { Screens->PlayKeys->ResetAll(); });
}

TSharedRef<SWidget> SOptionsScreen::Controller()
{
	const auto Fast = [this](const TCHAR* Name, const TCHAR* About, FName Called, double FPlaySettings::* Which) { return Row(Name, About, {Amount(Called, FPlaySettings::LeastStick, FPlaySettings::MostStick, 0.1, Which)}); };
	const auto Quiet = [this](const TCHAR* Name, FName Called, double FPlaySettings::* Which)
	{
		return Row(Name, TEXT("How far it goes before anything happens. The game's own is 2."), {Amount(Called, 0, FPlaySettings::MostStick, 0.1, Which)});
	};
	const auto Swap = [](const TCHAR* Called, bool bSwap)
	{
		const FKey A = EKeys::Gamepad_FaceButton_Bottom, B = EKeys::Gamepad_FaceButton_Right;
		return Pieces::Choice(TAttribute<FText>::CreateLambda([A, B, bSwap] { return FText::Format(INVTEXT("{0} chooses, {1} goes back"), PadActions::NameOf(bSwap ? B : A), PadActions::NameOf(bSwap ? A : B)); }), Called,
			[bSwap] { return FPlaySettings::Get().bSwapSelect == bSwap; }, [bSwap]
			{
				FPlaySettings::Get().bSwapSelect = bSwap;
				FPlaySettings::Get().Save();
			});
	};
	const TSharedRef<SWidget> Rows = Beside(SNew(SVerticalBox)
		+ Fast(TEXT("Looking sideways"), TEXT("How fast the stick turns you. The game's own is 5."), "Options.LookX", &FPlaySettings::LookX)
		+ Fast(TEXT("Looking up and down"), TEXT("The game's own is 5."), "Options.LookY", &FPlaySettings::LookY)
		+ Quiet(TEXT("Dead zone for looking"), "Options.LookQuiet", &FPlaySettings::LookQuiet)
		+ Row(TEXT("Look the other way around"), TEXT("Only with the stick, not with the mouse."), {Switch(TEXT("Sideways"), TEXT("Options.InvertLookX"), &FPlaySettings::bInvertLookX), Switch(TEXT("Up and down"), TEXT("Options.InvertLookY"), &FPlaySettings::bInvertLookY)})
		+ Row(TEXT("Vibration"), TEXT("When you build, turn, dismantle and paint."), {Value(TEXT("On"), TEXT("Options.Rumble.1"), &FPlaySettings::bRumble, true), Value(TEXT("Off"), TEXT("Options.Rumble.0"), &FPlaySettings::bRumble, false)})
		+ Row(TEXT("Stick for looking"), TEXT("The other one walks. In menus and wheels they stay as they are."), {Value(TEXT("Right"), TEXT("Options.SouthPaw.0"), &FPlaySettings::bSouthPaw, false), Value(TEXT("Left"), TEXT("Options.SouthPaw.1"), &FPlaySettings::bSouthPaw, true)})
		+ Row(TEXT("Names of the buttons"), TEXT("As they are called on your controller."), {Value(TEXT("Xbox"), TEXT("Options.PlayStation.0"), &FPlaySettings::bPlayStation, false), Value(TEXT("PlayStation"), TEXT("Options.PlayStation.1"), &FPlaySettings::bPlayStation, true)})
		+ Row(TEXT("Lining up"), TEXT("What its button does while you build."), {Value(TEXT("While held"), TEXT("Options.Snap.1"), &FPlaySettings::bHoldToSnap, true), Value(TEXT("On and off"), TEXT("Options.Snap.0"), &FPlaySettings::bHoldToSnap, false)}),
		SNew(SVerticalBox)
		+ Fast(TEXT("Walking sideways"), TEXT("How fast the stick walks. The game's own is 10."), "Options.MoveX", &FPlaySettings::MoveX)
		+ Fast(TEXT("Walking ahead and back"), TEXT("The game's own is 10."), "Options.MoveY", &FPlaySettings::MoveY)
		+ Quiet(TEXT("Dead zone for walking"), "Options.MoveQuiet", &FPlaySettings::MoveQuiet)
		+ Row(TEXT("Walk the other way around"), TEXT("With the stick."), {Switch(TEXT("Sideways"), TEXT("Options.InvertMoveX"), &FPlaySettings::bInvertMoveX), Switch(TEXT("Ahead and back"), TEXT("Options.InvertMoveY"), &FPlaySettings::bInvertMoveY)})
		+ Row(TEXT("Strength of the vibration"), TEXT("The game's own is 10."), {Amount("Options.RumbleStrength", 0, FPlaySettings::MostRumble, 1, &FPlaySettings::RumbleStrength)})
		+ Row(TEXT("Choosing and going back"), TEXT("Which button does what in menus."), {Swap(TEXT("Options.Swap.0"), false), Swap(TEXT("Options.Swap.1"), true)})
		+ Row(TEXT("When the controller is gone"), TEXT("Such as with an empty battery."), {Value(TEXT("Show the keys"), TEXT("Options.LeavesPad.1"), &FPlaySettings::bLeavesPad, true), Value(TEXT("Keep its buttons"), TEXT("Options.LeavesPad.0"), &FPlaySettings::bLeavesPad, false)})
		+ Unless(&FPlaySettings::bHoldToSnap, Row(TEXT("Once it is on"), TEXT("How long it stays on."), {Value(TEXT("Until you stop building"), TEXT("Options.KeepSnap.0"), &FPlaySettings::bRememberSnapping, false), Value(TEXT("Until you press it again"), TEXT("Options.KeepSnap.1"), &FPlaySettings::bRememberSnapping, true)})));
	return SNew(SBox).Padding(0, 8, 0, 0)
	[
		SNew(SScrollBox).Tag("Options.Controller").ScrollBarStyle(&Ui::ScrollBar())
		+ SScrollBox::Slot().Padding(0, 0, 12, 0) [ Rows ]
	];
}

TSharedRef<SWidget> SOptionsScreen::OnScreen()
{
	const auto Size = [this](const TCHAR* Name, const TCHAR* About, FName Called, double FPlaySettings::* Which) { return Row(Name, About, {Amount(Called, FPlaySettings::LeastSize, FPlaySettings::MostSize, 0.1, Which)}); };
	return Beside(SNew(SVerticalBox)
		+ Size(TEXT("Size of the help"), TEXT("Also of the hotbar, compass and wheels. The game's own is 4.5."), "Options.HudSize", &FPlaySettings::HudSize)
		+ Size(TEXT("Size of tips"), TEXT("They show when the mouse rests on something. The game's own is 4.5."), "Options.TipSize", &FPlaySettings::TipSize)
		+ Row(TEXT("Dark behind the compass and hotbar"), TEXT("If they are hard to read. The game's own is 0."), {Amount("Options.Backdrop", 0, 10, 0.1, &FPlaySettings::Backdrop)}),
		SNew(SVerticalBox)
		+ Row(TEXT("Black behind the help"), TEXT("Makes it easier to read while you build and dismantle."), {Value(TEXT("On"), TEXT("Options.Contrast.1"), &FPlaySettings::bHighContrast, true), Value(TEXT("Off"), TEXT("Options.Contrast.0"), &FPlaySettings::bHighContrast, false)})
		+ Row(TEXT("Cost"), TEXT("How large the list is while you build and dismantle."), {Value(TEXT("Large"), TEXT("Options.SmallCost.0"), &FPlaySettings::bSmallCost, false), Value(TEXT("Small"), TEXT("Options.SmallCost.1"), &FPlaySettings::bSmallCost, true)})
		+ Row(TEXT("Names in the wheels"), TEXT("Under the pictures: of similar parts, and of the hotbar with a controller."), {Value(TEXT("On"), TEXT("Options.Names.1"), &FPlaySettings::bNamesInWheels, true), Value(TEXT("Off"), TEXT("Options.Names.0"), &FPlaySettings::bNamesInWheels, false)}));
}

TSharedRef<SWidget> SOptionsScreen::Buttons()
{
	return Changes(TEXT("Options.Button"), PadActions::All(), {TEXT("Building"), TEXT("Moving")}, {TEXT("Dismantling"), TEXT("Customizing"), TEXT("Selecting"), TEXT("Settings of parts"), TEXT("Blueprint")},
		[this] { return Screens->PlayKeys->SaidOfButtons(); }, [] { return !FPlaySettings::Get().Buttons.IsEmpty(); }, [this] { Screens->PlayKeys->ResetButtons(); });
}

TSharedRef<SWidget> SOptionsScreen::ChangeRow(const FKeyAction& Action)
{
	const FKey Usual = Action.Usual;
	return ChangeRow(TEXT("Options.Key"), Usual.ToString(), Action.Does, FPlayKeys::Shown(Usual), INVTEXT("Press a key"), [this, Usual] { return Screens->PlayKeys->IsAskingFor(Usual); },
		[] { return false; }, [Usual] { return FPlayKeys::IsUsual(Usual); }, [this, Usual] { Screens->PlayKeys->Ask(Usual); }, [this, Usual] { Screens->PlayKeys->ResetKey(Usual); });
}

TSharedRef<SWidget> SOptionsScreen::ChangeRow(const FPadAction& Action)
{
	const FName Id = Action.Id;
	return ChangeRow(TEXT("Options.Button"), Id.ToString(), Action.Does, FPlayKeys::Button(Id), INVTEXT("Press a button"), [this, Id] { return Screens->PlayKeys->IsAskingForButton(Id); },
		[&Action] { return !PadActions::Clashes(Action).IsEmpty() || PadActions::IsHiddenByNudging(Action); }, [&Action] { return PadActions::ButtonOf(Action) == Action.Usual; },
		[this, Id] { Screens->PlayKeys->AskButton(Id); }, [this, &Action] { Screens->PlayKeys->ChooseButton(Action.Id, Action.Usual); });
}

/** A row in yellow shares its button with another. */
TSharedRef<SWidget> SOptionsScreen::ChangeRow(const FString& Called, const FString& Name, const TCHAR* Does, const TAttribute<FText>& Now, const FText& Press,
	TFunction<bool()> IsAsking, TFunction<bool()> IsShared, TFunction<bool()> IsUsual, TFunction<void()> Ask, TFunction<void()> Reset)
{
	return SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(0, 0, 12, 0)
		[
			SNew(STextBlock).Text(FText::FromString(Does)).Font(Ui::Font()).AutoWrapText(true).ColorAndOpacity_Lambda([IsShared] { return FSlateColor(IsShared() ? Ui::Warning : Ui::Text); })
		]
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
		[
			SNew(SBox).MinDesiredWidth(160)
			[
				Pieces::Choice(TAttribute<FText>::CreateLambda([Now, Press, IsAsking] { return IsAsking() ? Press : Now.Get(); }), FName(Called + TEXT(".") + Name), IsAsking, Ask)
			]
		]
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 0, 0, 0)
		[
			SNew(SBox).WidthOverride(72).Visibility_Lambda([IsUsual] { return IsUsual() ? EVisibility::Hidden : EVisibility::Visible; })
			[
				Pieces::Button(INVTEXT("Reset"), Ui::Button(), FName(Called + TEXT("Reset.") + Name), Reset)
			]
		];
}

TSharedRef<SWidget> SOptionsScreen::Building()
{
	const auto OnOff = [](const FString& Called, bool FPlaySettings::* Which) -> TArray<TSharedRef<SWidget>>
	{
		return {Value(TEXT("On"), *(Called + TEXT(".1")), Which, true), Value(TEXT("Off"), *(Called + TEXT(".0")), Which, false)};
	};
	const TSharedRef<SVerticalBox> Side = SNew(SVerticalBox)
		.Visibility_Lambda([] { return FPlaySettings::Get().HologramFacing == 0 ? EVisibility::Hidden : EVisibility::Visible; })
		+ Row(TEXT("What faces you"), TEXT("Of a part that turns to you."), {Value(TEXT("Its side"), TEXT("Options.Offset.0"), &FPlaySettings::HologramOffset, 0), Value(TEXT("Its front"), TEXT("Options.Offset.90"), &FPlaySettings::HologramOffset, 90)});
	return Beside(SNew(SVerticalBox)
		+ Row(TEXT("Build with one click"), TEXT("Hold the click to set a height or an angle, and let go to build."), OnOff(TEXT("Options.OneClick"), &FPlaySettings::bOneClickBuild))
		+ Row(TEXT("Move parts apart"), TEXT("A part moves out of the space that others need."), OnOff(TEXT("Options.Apart"), &FPlaySettings::bClearanceSeparation))
		+ Row(TEXT("Clearance boxes"), TEXT("They show the space that parts need, as you build."), OnOff(TEXT("Options.Clearance"), &FPlaySettings::bShowClearance))
		+ Row(TEXT("Which way a part starts"), TEXT("The wheel still turns it from there."),
			{Value(TEXT("Always the same"), TEXT("Options.Facing.0"), &FPlaySettings::HologramFacing, 0), Value(TEXT("To you, when you take it"), TEXT("Options.Facing.1"), &FPlaySettings::HologramFacing, 1), Value(TEXT("Always to you"), TEXT("Options.Facing.2"), &FPlaySettings::HologramFacing, 2)})
		+ SVerticalBox::Slot().AutoHeight() [ Side ],
		SNew(SVerticalBox)
		+ Row(TEXT("Take settings along"), TEXT("When you take the same part: such as its recipe and clock speed."), OnOff(TEXT("Options.SampleSettings"), &FPlaySettings::bSampleSettings))
		+ Row(TEXT("Take colors along"), TEXT("When you take the same part: its swatch or metal finish."), OnOff(TEXT("Options.SampleColors"), &FPlaySettings::bSampleColors))
		+ SVerticalBox::Slot().AutoHeight() [ PreviewColors() ]);
}

TSharedRef<SWidget> SOptionsScreen::PreviewColors()
{
	const auto Mixed = [this](const TCHAR* Name, int32 Which)
	{
		return Pieces::Choice(FText::FromString(Name), FName(*FString::Printf(TEXT("Options.Preview.%d"), Which)), [this, Which] { return Preview == Which; }, [this, Which]
		{
			Preview = Which;
			Mix->Read();
		});
	};
	const TSharedRef<SWidget> Result = SNew(SVerticalBox)
		+ Row(TEXT("Colors of previews"), TEXT("For parts that you are about to place or dismantle."), {Mixed(TEXT("Fits"), 0), Mixed(TEXT("Overlaps"), 1), Mixed(TEXT("Blocked"), 2), Mixed(TEXT("Dismantle"), 3)})
		+ SVerticalBox::Slot().AutoHeight()
		[
			SAssignNew(Mix, SColorMix, [this] { return Color(FPlaySettings::Get()); }, [this](const FLinearColor& To) { Color(FPlaySettings::Get()) = To; }, [] { FPlaySettings::Get().Save(); }).Screen(TEXT("Options"))
		]
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Left).Padding(0, 8, 0, 0)
		[
			Pieces::Button(INVTEXT("Back to the game's color"), Ui::Button(), "Options.Usual", [this]
			{
				FPlaySettings Usual;
				Color(FPlaySettings::Get()) = Color(Usual);
				FPlaySettings::Get().Save();
				Mix->Read();
			})
		];
	Mix->Read();
	return Result;
}

TSharedRef<SWidget> SOptionsScreen::Amount(FName Called, double Least, double Most, double Step, double FPlaySettings::* Which)
{
	const auto Get = [Which] { return FPlaySettings::Get().*Which; };
	const auto Take = [=](double To) { FPlaySettings::Get().*Which = FMath::Clamp(FMath::GridSnap(To, Step), Least, Most); };
	return SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth()
		[
			SNew(SBox).WidthOverride(400).HeightOverride(32)
			[
				SNew(SOverlay)
				+ SOverlay::Slot().VAlign(VAlign_Center).Padding(5, 0) [ SNew(SBox).HeightOverride(6) [ SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Line) ] ]
				+ SOverlay::Slot()
				[
					SNew(SSlider).Tag(FName(Called.ToString() + TEXT("Slider"))).Style(&Pieces::Slider()).IsFocusable(false).MinValue(Least).MaxValue(Most)
					.Value_Lambda([Get] { return float(Get()); })
					.OnValueChanged_Lambda([Take](float To) { Take(To); })
					.OnMouseCaptureEnd_Lambda([] { FPlaySettings::Get().Save(); })
				]
			]
		]
		+ SHorizontalBox::Slot().AutoWidth().Padding(12, 0, 0, 0)
		[
			SNew(SBox).WidthOverride(96)
			[
				Pieces::NumberField(Called, Get, [Take](double To)
				{
					Take(To);
					FPlaySettings::Get().Save();
				}, 1)
			]
		];
}

FLinearColor& SOptionsScreen::Color(FPlaySettings& From) const
{
	FLinearColor* const All[] = {&From.Fits, &From.Overlaps, &From.Blocked, &From.Dismantle};
	return *All[Preview];
}

void SOptionsScreen::Escape()
{
	Screens->Show(EScreen::Open);
}
