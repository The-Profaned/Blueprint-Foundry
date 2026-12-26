#include "SDeviceScreen.h"

#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Framework/Application/SlateApplication.h"
#include "SBlueprintPieces.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Input/SSlider.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
/** As in the helper, src/augment/options.ts. */
constexpr double MostFlow = 600, LeastIntensity = 10, MostIntensity = 100;
constexpr int32 MostLetters = 20, Groups = 8, LightColors = 7;

TSharedRef<SWidget> Head(const FText& Words)
{
	return Ui::Label(Words, Ui::Heading, Ui::Text, true);
}

TSharedRef<SWidget> Note(const TAttribute<FText>& Words)
{
	const TSharedRef<STextBlock> Text = Ui::Label(Words, Ui::Body, Ui::Muted);
	Text->SetAutoWrapText(true);
	return Text;
}
}

void SDeviceScreen::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	const TAttribute<FHandItem> Part = TAttribute<FHandItem>::CreateLambda([this] { return FHandItem{Screens->Machine.Type, false}; });
	ChildSlot
	[
		SNew(SBorder).BorderImage(Pieces::Fill()).BorderBackgroundColor(Ui::Shade).HAlign(HAlign_Center).VAlign(VAlign_Center)
		[
			SNew(SBox).WidthOverride(720)
			[
				Pieces::Panel(SNew(SVerticalBox)
					+ SVerticalBox::Slot().AutoHeight()
					[
						SNew(SHorizontalBox)
						+ SHorizontalBox::Slot().AutoWidth() [ Screens->Picture(Part, 64) ]
						+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(16, 0)
						[
							SNew(STextBlock).Tag("Device.Name").Font(Ui::Font(Ui::Title, true)).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
							.Text_Lambda([this] { return FText::FromString(Screens->Machine.Name); })
						]
						+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top) [ Pieces::Button(INVTEXT("Done"), Ui::MainButton(), "Device.Done", [this] { Escape(); }) ]
					]
					+ SVerticalBox::Slot().AutoHeight() [ SAssignNew(Rows, SVerticalBox) ]
					+ SVerticalBox::Slot().AutoHeight() [ SAssignNew(Numbers, SVerticalBox).Tag("Device.Numbers") ]
					+ SVerticalBox::Slot().AutoHeight() [ SNew(SBlueprintMessage, *Screens, EScreen::Device).Tag("Device.Message") ])
			]
		]
	];
}

const FJsonObject& SDeviceScreen::Now() const
{
	static const FJsonObject None;
	return Screens->Machine.Options ? *Screens->Machine.Options : None;
}

void SDeviceScreen::FillReadings()
{
	Numbers->ClearChildren();
	const FScreenReadings& Its = Screens->Machine.Readings;
	for (const FScreenReadingGroup& Group : Its.Groups)
	{
		Numbers->AddSlot().AutoHeight().Padding(0, 24, 0, 0) [ Head(FText::FromString(Group.Title)) ];
		for (const FScreenReading& Row : Group.Rows)
		{
			Numbers->AddSlot().AutoHeight().Padding(0, 8, 0, 0)
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().FillWidth(1) [ Ui::Label(FText::FromString(Row.Name), Ui::Body, Ui::Muted) ]
				+ SHorizontalBox::Slot().AutoWidth() [ Ui::Label(FText::FromString(Row.Value)) ]
			];
			if (Row.Share < 0) continue;
			const TSharedRef<SHorizontalBox> Bar = SNew(SHorizontalBox);
			if (Row.Share > 0) Bar->AddSlot().FillWidth(Row.Share) [ SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Accent) ];
			if (Row.Share < 1) Bar->AddSlot().FillWidth(1 - Row.Share);
			Numbers->AddSlot().AutoHeight().Padding(0, 4, 0, 0)
			[
				SNew(SBox).HeightOverride(6) [ SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Line).Padding(0) [ Bar ] ]
			];
		}
	}
	if (!Its.Note.IsEmpty()) Numbers->AddSlot().AutoHeight().Padding(0, 16, 0, 0) [ Note(FText::FromString(Its.Note)) ];
}

void SDeviceScreen::Fill()
{
	FillReadings();
	const bool bIsLight = Now().HasField(TEXT("intensity"));
	AmountField = bIsLight ? TEXT("intensity") : TEXT("flow");
	AmountTag = bIsLight ? TEXT("Intensity") : TEXT("Flow");
	Now().TryGetNumberField(AmountField, Shown);
	NameIs = Now().HasField(TEXT("tag")) ? TEXT("tag") : TEXT("name");
	if (!NameField || !NameField->HasKeyboardFocus()) Now().TryGetStringField(NameIs, NameText);
	// The widgets stay as long as they fit, because one of them may have the keyboard.
	TArray<FString> Has;
	for (const auto& [Name, Value] : Now().Values) Has.Add(FString(Name));
	if (Has == Built) return;
	Built = Has;
	Rows->ClearChildren();
	const auto Add = [this](const FText& Title, const TSharedRef<SWidget>& Content, const FText& About = FText())
	{
		Rows->AddSlot().AutoHeight().Padding(0, 24, 0, 8) [ Head(Title) ];
		Rows->AddSlot().AutoHeight() [ Content ];
		if (!About.IsEmpty()) Rows->AddSlot().AutoHeight().Padding(0, 8, 0, 0) [ Note(About) ];
	};
	if (Now().HasField(TEXT("priorities"))) Add(INVTEXT("Priority of each input"), Priorities(), INVTEXT("What comes in at the highest priority goes first. The others fill what room is left."));
	if (Now().HasField(TEXT("flow"))) Add(INVTEXT("Most it lets through"), Amount(0, MostFlow, INVTEXT("m³ per min")));
	if (Now().HasField(TEXT("isOn")))
		Add(bIsLight ? INVTEXT("Light") : INVTEXT("Power"), Choices(TEXT("On"), {INVTEXT("Off"), INVTEXT("On")}, [this] { return Now().GetBoolField(TEXT("isOn")) ? 1 : 0; },
			[](FJsonObject& Request, int32 To) { Request.SetBoolField(TEXT("isOn"), To == 1); }), bIsLight ? FText() : INVTEXT("Switched on, it connects the power grids at its two sides."));
	if (bIsLight)
	{
		TArray<FText> Names;
		for (int32 I = 1; I <= LightColors; ++I) Names.Add(FText::AsNumber(I));
		Add(INVTEXT("Color"), Choices(TEXT("Color"), Names, [this] { return Now().GetIntegerField(TEXT("color")); },
			[](FJsonObject& Request, int32 To) { Request.SetNumberField(TEXT("color"), To); }), INVTEXT("Every world has its own seven light colors. A blueprint only keeps which of them it is."));
		Add(INVTEXT("Intensity"), Amount(LeastIntensity, MostIntensity, INVTEXT("%")));
		Add(INVTEXT("Night mode"), Choices(TEXT("NightOnly"), {INVTEXT("Off"), INVTEXT("On")}, [this] { return Now().GetBoolField(TEXT("isNightOnly")) ? 1 : 0; },
			[](FJsonObject& Request, int32 To) { Request.SetBoolField(TEXT("isNightOnly"), To == 1); }), INVTEXT("In night mode it's dark during the day."));
	}
	if (Now().HasField(TEXT("lights")))
	{
		// The next panel has the same widgets, and another number of lights.
		const TSharedRef<SWidget> Lights = Note(TAttribute<FText>::CreateLambda([this]
		{
			int32 Number = 0;
			Now().TryGetNumberField(TEXT("lights"), Number);
			return Number ? FText::Format(INVTEXT("Every change here goes to the {0} {0}|plural(one=light,other=lights) wired to its light connector."), Number)
				: INVTEXT("No lights are wired to its light connector.");
		}));
		Lights->SetTag("Device.Lights");
		Rows->AddSlot().AutoHeight().Padding(0, 24, 0, 0) [ Lights ];
	}
	if (Now().HasField(TEXT("group")))
	{
		TArray<FText> Names = {INVTEXT("None")};
		for (int32 I = 1; I <= Groups; ++I) Names.Add(FText::AsNumber(I));
		Add(INVTEXT("Priority group"), Choices(TEXT("Group"), Names, [this] { return Now().GetIntegerField(TEXT("group")); },
			[](FJsonObject& Request, int32 To) { Request.SetNumberField(TEXT("group"), To); }), INVTEXT("When power runs short, group 8 turns off first and group 1 last. Without a group it stays on."));
	}
	if (Now().HasField(TEXT("isPaused")))
		Add(INVTEXT("Standby"), Choices(TEXT("Paused"), {INVTEXT("Running"), INVTEXT("Standby")}, [this] { return Now().GetBoolField(TEXT("isPaused")) ? 1 : 0; },
			[](FJsonObject& Request, int32 To) { Request.SetBoolField(TEXT("isPaused"), To == 1); }));
	if (Now().HasField(TEXT("tag"))) Add(INVTEXT("Name on its sign"), Name(MostLetters, INVTEXT("No name, so the sign is off")));
	if (Now().HasField(TEXT("name"))) Add(INVTEXT("Name"), Name(0, INVTEXT("The usual name")));
	if (Now().HasField(TEXT("isLoading")))
		Add(INVTEXT("Vehicles that stop here"), Choices(TEXT("Loading"), {INVTEXT("Unload"), INVTEXT("Load")}, [this] { return Now().GetBoolField(TEXT("isLoading")) ? 1 : 0; },
			[](FJsonObject& Request, int32 To) { Request.SetBoolField(TEXT("isLoading"), To == 1); }));
	if (Now().HasField(TEXT("replacesFuel")))
		Add(INVTEXT("Vehicles with another fuel"), Choices(TEXT("ReplacesFuel"), {INVTEXT("Keep it"), INVTEXT("Replace it")}, [this] { return Now().GetBoolField(TEXT("replacesFuel")) ? 1 : 0; },
			[](FJsonObject& Request, int32 To) { Request.SetBoolField(TEXT("replacesFuel"), To == 1); }), INVTEXT("Replacing puts the station's own fuel in their tank and throws the other kind away."));
}

TSharedRef<SWidget> SDeviceScreen::Choices(const FString& Called, const TArray<FText>& Names, TFunction<int32()> Get, TFunction<void(FJsonObject&, int32)> Set)
{
	const TSharedRef<SHorizontalBox> Row = SNew(SHorizontalBox);
	for (int32 I = 0; I < Names.Num(); ++I)
		Row->AddSlot().AutoWidth().Padding(0, 0, 8, 0)
		[
			Pieces::Choice(Names[I], FName(*FString::Printf(TEXT("Device.%s.%d"), *Called, I)), [Get, I] { return Get() == I; }, [this, Get, Set, I]
			{
				if (Get() != I) Send([Set, I](FJsonObject& Request) { Set(Request, I); });
			})
		];
	return Row;
}

TSharedRef<SWidget> SDeviceScreen::Priorities()
{
	const TSharedRef<SVerticalBox> All = SNew(SVerticalBox);
	const auto Priority = [this](int32 Input) { return Now().HasField(TEXT("priorities")) ? int32(Now().GetArrayField(TEXT("priorities"))[Input]->AsNumber()) : 0; };
	// The game numbers them from the center, then right, then left.
	for (const auto& [Input, Side] : {TPair<int32, FText>(2, INVTEXT("Left")), TPair<int32, FText>(0, INVTEXT("Center")), TPair<int32, FText>(1, INVTEXT("Right"))})
		All->AddSlot().AutoHeight().Padding(0, 0, 0, 8)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ SNew(SBox).WidthOverride(96) [ Ui::Label(Side) ] ]
			+ SHorizontalBox::Slot().AutoWidth()
			[
				Choices(FString::Printf(TEXT("Input%d"), Input), {INVTEXT("Low"), INVTEXT("Medium"), INVTEXT("High")}, [Priority, Input] { return Priority(Input); }, [Priority, Input](FJsonObject& Request, int32 To)
				{
					TArray<TSharedPtr<FJsonValue>> Values;
					for (int32 I = 0; I < 3; ++I) Values.Add(MakeShared<FJsonValueNumber>(I == Input ? To : Priority(I)));
					Request.SetArrayField(TEXT("priorities"), Values);
				})
			]
		];
	return All;
}

TSharedRef<SWidget> SDeviceScreen::Amount(double Least, double Most, const FText& Unit)
{
	return SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center)
		[
			SNew(SBox).HeightOverride(32)
			[
				SNew(SOverlay)
				+ SOverlay::Slot().VAlign(VAlign_Center).Padding(5, 0) [ SNew(SBox).HeightOverride(6) [ SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Line) ] ]
				+ SOverlay::Slot()
				[
					SNew(SSlider).Tag(FName("Device." + AmountTag + "Slider")).Style(&Pieces::Slider()).IsFocusable(false).MinValue(Least).MaxValue(Most).MouseUsesStep(true).StepSize(1)
					.Value_Lambda([this] { return Shown; })
					.OnValueChanged_Lambda([this](float To) { Shown = FMath::RoundToDouble(To); })
					.OnMouseCaptureEnd_Lambda([this, Least, Most] { SetAmount(Shown, Least, Most); })
				]
			]
		]
		+ SHorizontalBox::Slot().AutoWidth().Padding(12, 0, 8, 0)
		[ SNew(SBox).WidthOverride(96) [ Pieces::NumberField(FName("Device." + AmountTag), [this] { return Shown; }, [this, Least, Most](double To) { SetAmount(To, Least, Most); }, 1) ] ]
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ Ui::Label(Unit, Ui::Body, Ui::Muted) ];
}

TSharedRef<SWidget> SDeviceScreen::Name(int32 Most, const FText& Hint)
{
	return SAssignNew(NameField, SEditableTextBox).Tag("Device.Tag").Style(&Ui::Field()).SelectAllTextWhenFocused(true).ClearKeyboardFocusOnCommit(false)
		.OnKeyCharHandler_Lambda([this, Most](const FGeometry&, const FCharacterEvent& Event)
		{
			const bool bFull = Most > 0 && NameText.Len() >= Most && !NameField->AnyTextSelected();
			return bFull && FChar::IsPrint(Event.GetCharacter()) ? FReply::Handled() : FReply::Unhandled();
		})
		.HintText(Hint)
		.Text_Lambda([this] { return FText::FromString(NameText); })
		.OnTextChanged_Lambda([this](const FText& Typed) { NameText = Typed.ToString(); })
		.OnTextCommitted_Lambda([this, Most](const FText&, ETextCommit::Type)
		{
			// What is pasted can be longer.
			if (Most > 0) NameText.LeftInline(Most);
			if (!Now().GetStringField(NameIs).Equals(NameText)) Send([this](FJsonObject& Request) { Request.SetStringField(NameIs, NameText); });
		});
}

void SDeviceScreen::Send(TFunction<void(FJsonObject&)> Change)
{
	Screens->GetPawn().Ask(TEXT("options"), [&](FJsonObject& Request)
	{
		Request.SetArrayField(TEXT("ids"), {MakeShared<FJsonValueString>(Screens->Machine.Id)});
		Change(Request);
	});
	// Shows it at once, because the next click can come before the answer.
	if (Screens->Machine.Options) Change(*Screens->Machine.Options);
}

void SDeviceScreen::SetAmount(double To, double Least, double Most)
{
	Shown = FMath::Clamp(To, Least, Most);
	if (!FMath::IsNearlyEqual(Shown, Now().GetNumberField(AmountField), 0.05)) Send([this](FJsonObject& Request) { Request.SetNumberField(AmountField, Shown); });
}

void SDeviceScreen::Escape()
{
	// A field that is still being typed in hands over its words only when it loses the keyboard.
	FSlateApplication::Get().SetKeyboardFocus(AsShared());
	Screens->Show(EScreen::None);
}
