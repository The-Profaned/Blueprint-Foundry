#include "SSignScreen.h"

#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Framework/Application/SlateApplication.h"
#include "PartView.h"
#include "SBlueprintPieces.h"
#include "SignPictures.h"
#include "SPickers.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Input/SMultiLineEditableTextBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/Layout/SWrapBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
/** The game's name for the picture that fills the sign. */
const TCHAR* const Behind = TEXT("{BG}Background");
constexpr const TCHAR* Pattern = TEXT("auxiliary");

/** Slate puts Windows' line ends in, which must not look like a change. */
FString OneLineEnd(const FString& Text)
{
	return Text.Replace(TEXT("\r\n"), TEXT("\n")).Replace(TEXT("\r"), TEXT("\n"));
}

TSharedRef<SWidget> Head(const FText& Words)
{
	return Ui::Label(Words, Ui::Heading, Ui::Text, true);
}

EVisibility When(bool bShown)
{
	return bShown ? EVisibility::Visible : EVisibility::Collapsed;
}

FLinearColor ColorIn(const FJsonObject& Sign, const FString& Name)
{
	FLinearColor Color = FLinearColor::Black;
	const TArray<TSharedPtr<FJsonValue>>& Values = Sign.GetArrayField(Name);
	for (int32 I = 0; I < 4 && I < Values.Num(); ++I) Color.Component(I) = Values[I]->AsNumber();
	return Color;
}
}

void SSignScreen::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	bHasCustomPrepass = true;
	ChildSlot
	[
		SNew(SOverlay)
		+ SOverlay::Slot()
		[
			SNew(SBorder).BorderImage(Pieces::Fill()).BorderBackgroundColor(Ui::Shade).HAlign(HAlign_Center).VAlign(VAlign_Center)
			[
				SNew(SBox).WidthOverride(1160).HeightOverride(900)
				[
					Pieces::Panel(SNew(SVerticalBox)
						+ SVerticalBox::Slot().AutoHeight()
						[
							SNew(SHorizontalBox)
							+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center)
							[
								SNew(STextBlock).Tag("Sign.Name").Font(Ui::Font(Ui::Title, true)).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
								.Text_Lambda([this] { return Screens->NameOf({Type, false}); })
							]
							+ SHorizontalBox::Slot().AutoWidth() [ Pieces::Button(INVTEXT("Done"), Ui::MainButton(), "Sign.Done", [this] { Leave(); }) ]
						]
						+ SVerticalBox::Slot().FillHeight(1).Padding(0, 24, 0, 0)
						[
							SNew(SHorizontalBox)
							+ SHorizontalBox::Slot().AutoWidth() [ SNew(SBox).WidthOverride(560).Padding(FMargin(0, 0, 32, 0)) [ Looks() ] ]
							+ SHorizontalBox::Slot().FillWidth(1) [ Settings() ]
						]
						+ SVerticalBox::Slot().AutoHeight() [ SNew(SBlueprintMessage, *Screens, EScreen::Sign).Tag("Sign.Message") ])
				]
			]
		]
		+ SOverlay::Slot() [ SAssignNew(Icons, SIconPicker, *Screens).Screen(TEXT("Sign")) ]
	];
}

TSharedRef<SWidget> SSignScreen::Looks()
{
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center) [ SAssignNew(Preview, SBox).Tag("Sign.Preview") ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 24, 0, 8) [ Head(INVTEXT("Layout")) ]
		+ SVerticalBox::Slot().FillHeight(1)
		[
			SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar())
			+ SScrollBox::Slot() [ SAssignNew(Layouts, SWrapBox).UseAllottedSize(true) ]
		];
}

TSharedRef<SWidget> SSignScreen::Settings()
{
	const TSharedRef<SHorizontalBox> Colors = SNew(SHorizontalBox);
	const auto Add = [&](const TCHAR* Which, const FText& Words, const TAttribute<EVisibility>& Shown)
	{
		Colors->AddSlot().AutoWidth().Padding(0, 0, 8, 0)
		[
			SNew(SBox).Visibility(Shown)
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0, 0, 6, 0)
				[
					SNew(SBox).WidthOverride(20).HeightOverride(20)
					[
						SNew(SOverlay)
						+ SOverlay::Slot()
						[
							SNew(SImage).Image(Ui::Box())
							.ColorAndOpacity_Lambda([this, Which] { return Now ? ColorIn(*Now, Which).GetClamped().CopyWithNewOpacity(1) : FLinearColor::Transparent; })
						]
						+ SOverlay::Slot() [ SNew(SImage).Image(Ui::Edge(false)) ]
					]
				]
				+ SHorizontalBox::Slot().AutoWidth()
				[
					Pieces::Choice(Words, FName(FString(TEXT("Sign.Colors.")) + Which), [this, Which] { return Color == Which; }, [this, Which]
					{
						Color = Which;
						Mix->Read();
					})
				]
			]
		];
	};
	Add(TEXT("foreground"), INVTEXT("Text"), EVisibility::Visible);
	Add(TEXT("background"), INVTEXT("Background"), EVisibility::Visible);
	Add(Pattern, INVTEXT("Pattern"), TAttribute<EVisibility>::CreateLambda([this] { return When(InLayout(TEXT("icons")).Contains(Behind)); }));
	return SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar())
		+ SScrollBox::Slot() [ SAssignNew(Fields, SVerticalBox) ]
		+ SScrollBox::Slot() [ Head(INVTEXT("Colors")) ]
		+ SScrollBox::Slot().Padding(0, 8, 0, 12) [ Colors ]
		+ SScrollBox::Slot().Padding(0, 0, 8, 0)
		[
			SAssignNew(Mix, SColorMix, [this] { return Now ? ColorIn(*Now, Color) : FLinearColor::Black; }, [this](const FLinearColor& To)
			{
				const float Alpha = ColorIn(*Now, Color).A;
				TArray<TSharedPtr<FJsonValue>> Values;
				for (const float Each : {To.R, To.G, To.B, Alpha}) Values.Add(MakeShared<FJsonValueNumber>(Each));
				Now->SetArrayField(Color, Values);
				Touch();
			}, [this] { Send(); }).Screen(TEXT("Sign")).Bright(true)
		]
		+ SScrollBox::Slot().Padding(0, 24, 0, 8) [ Head(INVTEXT("Glow")) ]
		+ SScrollBox::Slot() [ Numbers(TEXT("glow"), {INVTEXT("Off"), INVTEXT("1"), INVTEXT("2"), INVTEXT("3")}) ]
		+ SScrollBox::Slot().Padding(0, 24, 0, 8) [ Head(INVTEXT("Finish")) ]
		+ SScrollBox::Slot() [ Numbers(TEXT("gloss"), {INVTEXT("Matte"), INVTEXT("Glossy")}) ];
}

TSharedRef<SWidget> SSignScreen::Numbers(const TCHAR* Field, const TArray<FText>& Names)
{
	const TSharedRef<SHorizontalBox> Row = SNew(SHorizontalBox);
	for (int32 I = 0; I < Names.Num(); ++I)
		Row->AddSlot().AutoWidth().Padding(0, 0, 8, 0)
		[
			Pieces::Choice(Names[I], FName(*FString::Printf(TEXT("Sign.%s.%d"), Field, I)),
				[this, Field, I] { return Now && FMath::RoundToInt32(Now->GetNumberField(Field)) == I; }, [this, Field, I]
				{
					Now->SetNumberField(Field, I);
					Touch();
					Send();
				})
		];
	return Row;
}

void SSignScreen::Open()
{
	const FScreenMachine& Machine = Screens->Machine;
	Id = Machine.Id;
	Type = Machine.Type;
	// Its own copy, because Machine still says what the blueprint has.
	Now = MakeShared<FJsonObject>();
	FJsonObject::Duplicate(Machine.Sign, Now);
	bTouched = false;
	bDraw = bList = true;
	Icons->Close();
	Color = TEXT("foreground");
	Mix->Read();
}

bool SSignScreen::CustomPrepass(float LayoutScaleMultiplier)
{
	if (bList && Now) ListFields();
	if (bDraw && Now) Draw();
	bList = bDraw = false;
	return true;
}

TArray<FString> SSignScreen::InLayout(const TCHAR* List) const
{
	TArray<FString> Names;
	if (!Now) return Names;
	const FString Mine = Now->GetStringField(TEXT("layout"));
	for (const TSharedPtr<FJsonValue>& Each : Now->GetArrayField(TEXT("layouts")))
		if (Each->AsObject()->GetStringField(TEXT("id")) == Mine) Each->AsObject()->TryGetStringArrayField(List, Names);
	return Names;
}

void SSignScreen::ListFields()
{
	Fields->ClearChildren();
	for (const FString& Name : InLayout(TEXT("texts")))
	{
		Fields->AddSlot().AutoHeight() [ Head(Name == TEXT("Label") ? INVTEXT("Label") : INVTEXT("Text")) ];
		Fields->AddSlot().AutoHeight().Padding(0, 8, 8, 16) [ TextField(Name) ];
	}
	const TArray<FString> Icon = InLayout(TEXT("icons"));
	for (const FString& Name : Icon)
	{
		Fields->AddSlot().AutoHeight() [ Head(Name == Behind ? INVTEXT("Pattern behind it") : Name == TEXT("Icon") ? INVTEXT("Icon") : INVTEXT("Second icon")) ];
		Fields->AddSlot().AutoHeight().Padding(0, 8, 8, 16) [ IconField(Name) ];
	}
	if (Color == Pattern && !Icon.Contains(Behind))
	{
		Color = TEXT("foreground");
		Mix->Read();
	}
}

TSharedRef<SWidget> SSignScreen::TextField(const FString& Name)
{
	return SNew(SBox).MinDesiredHeight(58).MaxDesiredHeight(110)
	[
		SNew(SMultiLineEditableTextBox).Tag(FName(TEXT("Sign.Text.") + Name)).Style(&Ui::Field()).AutoWrapText(true)
		.Text(FText::FromString(Now->GetObjectField(TEXT("texts"))->GetStringField(Name)))
		.OnTextChanged_Lambda([this, Name](const FText& Typed)
		{
			if (!Now) return;
			const TSharedPtr<FJsonObject> Texts = Now->GetObjectField(TEXT("texts"));
			const FString To = OneLineEnd(Typed.ToString());
			if (OneLineEnd(Texts->GetStringField(Name)).Equals(To)) return;
			Texts->SetStringField(Name, To);
			Touch();
		})
		.OnTextCommitted_Lambda([this](const FText&, ETextCommit::Type) { Send(); })
	];
}

TSharedRef<SWidget> SSignScreen::IconField(const FString& Name)
{
	const auto Icon = [this, Name]() -> const FScreenIcon*
	{
		const int32 Number = Now ? Now->GetObjectField(TEXT("icons"))->GetIntegerField(Name) : 0;
		return Screens->Catalog.Icons.FindByPredicate([Number](const FScreenIcon& Each) { return Each.Id == Number; });
	};
	return SNew(SButton).Tag(FName(TEXT("Sign.Icon.") + Name.Replace(TEXT("{BG}"), TEXT("")))).ButtonStyle(&Ui::Button()).IsFocusable(false)
		.OnClicked_Lambda([this, Name]
		{
			Icons->Ask(Now->GetObjectField(TEXT("icons"))->GetIntegerField(Name), Name == Behind ? TEXT("Material") : TEXT(""), [this, Name](const FScreenIcon& Chosen)
			{
				Now->GetObjectField(TEXT("icons"))->SetNumberField(Name, Chosen.Id);
				Touch();
				Send();
			});
			FocusSoon(Icons->Field());
			return FReply::Handled();
		})
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
			[
				SNew(SBox).WidthOverride(36).HeightOverride(36)
				[ SNew(SImage).Image_Lambda([this, Icon] { const FScreenIcon* Its = Icon(); return Screens->Pictures->Texture(Its ? Its->Icon : FString()); }) ]
			]
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(12, 0)
			[
				SNew(STextBlock).Font(Ui::Font()).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
				.Text_Lambda([Icon] { const FScreenIcon* Its = Icon(); return Its ? FText::FromString(Its->Name) : INVTEXT("Unknown icon"); })
			]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ Ui::Label(INVTEXT("Change"), Ui::Body, Ui::Muted) ]
		];
}

void SSignScreen::Draw()
{
	USignPictures& Signs = Screens->GetPawn().GetParts().GetSigns();
	const TSharedPtr<SWidget> Large = Signs.Preview(Type, *Now, FVector2D(528, 330));
	Preview->SetContent(Large ? Large.ToSharedRef() : Ui::Label(INVTEXT("There is no preview without the full-quality looks from your game."), Ui::Body, Ui::Muted));
	Layouts->ClearChildren();
	for (const TSharedPtr<FJsonValue>& Each : Now->GetArrayField(TEXT("layouts")))
	{
		const FString Its = Each->AsObject()->GetStringField(TEXT("id"));
		FJsonObject Sign = *Now;
		Sign.SetStringField(TEXT("layout"), Its);
		const TSharedPtr<SWidget> Small = Signs.Preview(Type, Sign, FVector2D(152, 152));
		const FName Called(TEXT("Sign.Layout.") + Its);
		Layouts->AddSlot().Padding(0, 0, 8, 8)
		[
			SNew(SOverlay)
			+ SOverlay::Slot()
			[
				SNew(SButton).Tag(Called).ButtonStyle(&Ui::Button()).ContentPadding(0).NormalPaddingOverride(FMargin(4)).PressedPaddingOverride(FMargin(4)).IsFocusable(false)
				.OnClicked_Lambda([this, Its]
				{
					Now->SetStringField(TEXT("layout"), Its);
					bList = true;
					Touch();
					Send();
					return FReply::Handled();
				})
				[ Small ? Small.ToSharedRef() : Ui::Label(FText::Format(INVTEXT("Layout {0}"), Layouts->GetChildren()->Num() + 1)) ]
			]
			+ SOverlay::Slot() [ SNew(SImage).Image(Ui::Edge()).Visibility(Now->GetStringField(TEXT("layout")) == Its ? EVisibility::HitTestInvisible : EVisibility::Collapsed) ]
		];
	}
}

void SSignScreen::Touch()
{
	bTouched = bDraw = true;
}

void SSignScreen::Send()
{
	// A field also commits when the screen closes.
	if (!Now || !bTouched) return;
	bTouched = false;
	Screens->GetPawn().Ask(TEXT("sign"), [&](FJsonObject& Request)
	{
		Request.SetArrayField(TEXT("ids"), {MakeShared<FJsonValueString>(Id)});
		for (const TCHAR* Field : {TEXT("layout"), TEXT("texts"), TEXT("icons"), TEXT("foreground"), TEXT("background"), TEXT("auxiliary"), TEXT("glow"), TEXT("gloss")})
			Request.SetField(Field, Now->TryGetField(Field));
	});
}

void SSignScreen::Leave()
{
	// A field that is still being typed in hands over its words only when it loses the keyboard.
	FSlateApplication::Get().SetKeyboardFocus(AsShared());
	Send();
	Screens->Show(EScreen::None);
}

void SSignScreen::Escape()
{
	if (Icons->IsAsking()) Icons->Escape();
	else Leave();
}
