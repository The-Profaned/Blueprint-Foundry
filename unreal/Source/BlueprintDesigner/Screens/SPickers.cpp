#include "SPickers.h"

#include "Algo/AllOf.h"
#include "DesignerScreens.h"
#include "SBlueprintPieces.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Input/SSlider.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SWrapBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"
#include "Widgets/Views/STileView.h"

namespace
{
constexpr const TCHAR* Presets[] = {TEXT("000000"), TEXT("4A5663"), TEXT("A9B4BF"), TEXT("FFFFFF"), TEXT("C0392B"), TEXT("F08A24"), TEXT("F2C230"),
	TEXT("4CAF50"), TEXT("1FA193"), TEXT("2F80D0"), TEXT("7A52C7"), TEXT("CF5AA0")};
/** In percent. Signs in the person's worlds go up to 50,000. */
constexpr float Brightest = 100'000;

/** The game's kinds of icon in plain words. */
const TArray<TPair<FString, FText>> IconKinds = {{TEXT(""), INVTEXT("All")}, {TEXT("Building"), INVTEXT("Buildings")}, {TEXT("Part"), INVTEXT("Items")},
	{TEXT("Equipment"), INVTEXT("Equipment")}, {TEXT("Monochrome"), INVTEXT("White symbols")}, {TEXT("Material"), INVTEXT("Patterns")},
	{TEXT("Custom"), INVTEXT("Gestures and more")}, {TEXT("MapStamp"), INVTEXT("Map stamps")}};
}

void SPicker::Construct(const FArguments& InArgs, const TSharedRef<FPictures>& InPictures)
{
	Pictures = InPictures;
	Screen = InArgs._Screen;
	SetVisibility(TAttribute<EVisibility>::CreateLambda([this] { return IsAsking() ? EVisibility::Visible : EVisibility::Collapsed; }));
	ChildSlot
	[
		SNew(SBorder).Tag(FName(Screen + TEXT(".Icons"))).BorderImage(Pieces::Fill()).BorderBackgroundColor(Ui::Shade).HAlign(HAlign_Center).VAlign(VAlign_Center)
		[
			SNew(SBox).WidthOverride(1160).HeightOverride(900)
			[
				Pieces::Panel(SNew(SVerticalBox)
					+ SVerticalBox::Slot().AutoHeight()
					[
						SNew(SHorizontalBox)
						+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center) [ Ui::Label(InArgs._Title, Ui::Title, Ui::Text, true) ]
						+ SHorizontalBox::Slot().AutoWidth()
						[
							SNew(SBox).WidthOverride(320)
							[
								SAssignNew(Search, SEditableTextBox).Tag(FName(Screen + TEXT(".IconSearch"))).Style(&Ui::Field()).HintText(INVTEXT("Search names")).ClearKeyboardFocusOnCommit(false)
								.OnKeyCharHandler_Static(&FDesignerScreens::SkipHeldKey)
								.OnTextChanged_Lambda([this](const FText& To) { Words = To.ToString(); Fill(); })
							]
						]
						+ SHorizontalBox::Slot().AutoWidth().Padding(8, 0, 0, 0)
						[ Pieces::Button(INVTEXT("Cancel"), Ui::Button(), FName(Screen + TEXT(".IconCancel")), [this] { Close(); }) ]
					]
					+ SVerticalBox::Slot().AutoHeight().Padding(0, 16, 0, 0) [ SAssignNew(KindChoices, SWrapBox).UseAllottedSize(true) ]
					+ SVerticalBox::Slot().FillHeight(1).Padding(-4, 8, -4, 0)
					[
						SNew(SOverlay)
						+ SOverlay::Slot()
						[
							SAssignNew(List, STileView<TSharedPtr<FPick>>)
							.ListItemsSource(&Shown).OnGenerateTile(this, &SPicker::MakeTile)
							.ItemWidth(120).ItemHeight(120).ItemAlignment(EListItemAlignment::EvenlyWide)
							.SelectionMode(ESelectionMode::None).IsFocusable(false).ScrollBarStyle(&Ui::ScrollBar())
						]
						+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
						[
							SNew(STextBlock).Text(InArgs._Nothing).Font(Ui::Font(Ui::Heading)).ColorAndOpacity(Ui::Muted)
							.Visibility_Lambda([this] { return Shown.IsEmpty() ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
						]
					], true)
			]
		]
	];
}

void SPicker::Ask(TArray<FPick> InAll, const TArray<TPair<FString, FText>>& Kinds, const FString& InChosen, TFunction<void(const FString&)> InDo)
{
	All = MoveTemp(InAll);
	Chosen = InChosen;
	Do = MoveTemp(InDo);
	if (!Kinds.ContainsByPredicate([this](const TPair<FString, FText>& Each) { return Each.Key == Kind; })) Kind.Empty();
	KindChoices->ClearChildren();
	for (const auto& [Id, Name] : Kinds)
		KindChoices->AddSlot().Padding(0, 0, 8, 8)
		[
			Pieces::Choice(Name, FName(*FString::Printf(TEXT("%s.IconType.%s"), *Screen, *Id)), [this, Id] { return Kind == Id; }, [this, Id]
			{
				Kind = Id;
				Fill();
			})
		];
	Search->SetText(FText::GetEmpty());
	Fill();
}

void SPicker::Fill()
{
	Shown.Reset();
	for (const FPick& Pick : All)
		if ((Kind.IsEmpty() || Pick.Kind == Kind) && Pieces::Matches(Pick.Name, Words)) Shown.Add(MakeShared<FPick>(Pick));
	List->ScrollToTop();
	List->RequestListRefresh();
}

void SPicker::Escape()
{
	if (Words.IsEmpty()) Close();
	else Search->SetText(FText());
}

TSharedPtr<SWidget> SPicker::Field() const
{
	return Search;
}

TSharedRef<ITableRow> SPicker::MakeTile(TSharedPtr<FPick> Pick, const TSharedRef<STableViewBase>& Owner)
{
	const FText Name = FText::FromString(Pick->Name);
	const bool bPicture = Pictures->HasTexture(Pick->Picture);
	const TSharedRef<SVerticalBox> Tile = SNew(SVerticalBox);
	if (bPicture)
	{
		Tile->AddSlot().FillHeight(1).HAlign(HAlign_Center).VAlign(VAlign_Center)
		[ SNew(SBox).WidthOverride(72).HeightOverride(72) [ SNew(SImage).Image(Pictures->Texture(Pick->Picture)) ] ];
		// Centred by the slot: text that centres itself loses both ends when it is too long.
		Tile->AddSlot().AutoHeight().HAlign(HAlign_Center)
		[ SNew(STextBlock).Text(Name).Font(Ui::Font(Ui::Small)).ColorAndOpacity(Ui::Muted).OverflowPolicy(ETextOverflowPolicy::Ellipsis) ];
	}
	else
		Tile->AddSlot().FillHeight(1).VAlign(VAlign_Center)
		[ SNew(STextBlock).Text(Name).Font(Ui::Font()).ColorAndOpacity(Ui::Text).Justification(ETextJustify::Center).AutoWrapText(true) ];
	// The last part of a class path, such as Desc_IronPlate_C.
	FString Called = Pick->Id;
	Called.Split(TEXT("."), nullptr, &Called, ESearchCase::CaseSensitive, ESearchDir::FromEnd);
	return Pieces::Tile<TSharedPtr<FPick>>(Owner,
		SNew(SOverlay)
		+ SOverlay::Slot()
		[
			SNew(SButton).Tag(FName(*FString::Printf(TEXT("%s.IconTile.%s"), *Screen, *Called))).ButtonStyle(&Ui::Button()).ContentPadding(0).NormalPaddingOverride(FMargin(6)).PressedPaddingOverride(FMargin(6)).IsFocusable(false)
			.ToolTip(Ui::Tip(Pick->About.IsEmpty() ? Name : FText::Format(INVTEXT("{0}\n{1}"), Name, FText::FromString(Pick->About))))
			.OnClicked_Lambda([this, Pick]
			{
				// Closed first, because what comes of it may ask again.
				const TFunction<void(const FString&)> Its = MoveTemp(Do);
				Close();
				if (Its) Its(Pick->Id);
				return FReply::Handled();
			})
			[ Tile ]
		]
		+ SOverlay::Slot()
		[
			SNew(SImage).Image(Ui::Edge())
			.Visibility_Lambda([this, Id = Pick->Id] { return Chosen == Id ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
		]);
}

void SIconPicker::Construct(const FArguments& InArgs, FDesignerScreens& InScreens)
{
	Screens = &InScreens;
	SPicker::Construct(SPicker::FArguments().Screen(InArgs._Screen).Title(INVTEXT("Choose an icon")).Nothing(INVTEXT("No icon has that name.")), Screens->Pictures);
}

void SIconPicker::Ask(int32 InChosen, const FString& Only, TFunction<void(const FScreenIcon&)> InDo)
{
	TArray<FPick> Picks;
	for (const FScreenIcon& Icon : Screens->Catalog.Icons)
		if (Only.IsEmpty() || Icon.Type == Only) Picks.Add({FString::FromInt(Icon.Id), Icon.Name, Icon.Icon, Icon.Type});
	SPicker::Ask(MoveTemp(Picks), Only.IsEmpty() ? IconKinds : TArray<TPair<FString, FText>>(), FString::FromInt(InChosen), [this, InDo = MoveTemp(InDo)](const FString& Id)
	{
		const int32 Number = FCString::Atoi(*Id);
		if (const FScreenIcon* Icon = Screens->Catalog.Icons.FindByPredicate([Number](const FScreenIcon& Each) { return Each.Id == Number; })) InDo(*Icon);
	});
}

void SColorMix::Construct(const FArguments& InArgs, TFunction<FLinearColor()> InGet, TFunction<void(const FLinearColor&)> InSet, TFunction<void()> InDone)
{
	Screen = InArgs._Screen;
	bBright = InArgs._Bright;
	Get = MoveTemp(InGet);
	Set = MoveTemp(InSet);
	Done = MoveTemp(InDone);
	const TSharedRef<SWrapBox> Row = SNew(SWrapBox).UseAllottedSize(true);
	for (int32 I = 0; I < UE_ARRAY_COUNT(Presets); ++I)
	{
		const FLinearColor Color = FLinearColor::FromSRGBColor(FColor::FromHex(Presets[I]));
		Row->AddSlot().Padding(0, 0, 8, 8)
		[
			SNew(SButton).Tag(FName(*FString::Printf(TEXT("%s.Color.%d"), *Screen, I + 1))).ButtonStyle(&Ui::Button()).ContentPadding(0).NormalPaddingOverride(FMargin(2)).PressedPaddingOverride(FMargin(2)).IsFocusable(false)
			.OnClicked_Lambda([this, Color] { Take(Color); return FReply::Handled(); })
			[ SNew(SBox).WidthOverride(28).HeightOverride(28) [ SNew(SImage).Image(Ui::Box()).ColorAndOpacity(Color) ] ]
		];
	}
	ChildSlot
	[
		SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight() [ Row ]
		+ SVerticalBox::Slot().AutoHeight() [ Slider(TEXT("Hue"), 0, 360) ]
		+ SVerticalBox::Slot().AutoHeight() [ Slider(TEXT("Saturation"), 1, 1) ]
		+ SVerticalBox::Slot().AutoHeight() [ Slider(TEXT("Brightness"), 2, 1) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ SNew(SBox).WidthOverride(96) [ Ui::Label(INVTEXT("Color code"), Ui::Body, Ui::Muted) ] ]
			+ SHorizontalBox::Slot().AutoWidth()
			[
				SNew(SBox).WidthOverride(120)
				[
					SNew(SEditableTextBox).Tag(FName(Screen + TEXT(".ColorCode"))).Style(&Ui::Field()).SelectAllTextWhenFocused(true).ClearKeyboardFocusOnCommit(false)
					.Text_Lambda([this] { return FText::FromString(TEXT("#") + Code()); })
					.OnTextCommitted_Lambda([this](const FText& Typed, ETextCommit::Type)
					{
						FString To = Typed.ToString().TrimStartAndEnd();
						To.RemoveFromStart(TEXT("#"));
						// The code is shorter than the file's color, so an unchanged one mustn't replace it.
						if (To.Len() == 6 && To != Code() && Algo::AllOf(To, [](TCHAR Digit) { return FChar::IsHexDigit(Digit); })) Take(FLinearColor::FromSRGBColor(FColor::FromHex(To)));
					})
				]
			]
		]
	];
}

TSharedRef<SWidget> SColorMix::Slider(const TCHAR* Name, int32 Channel, float Most)
{
	const auto Colors = [this, Channel, Most]
	{
		TArray<FLinearColor> Row;
		constexpr int32 Steps = 6;
		for (int32 I = 0; I <= Steps; ++I)
		{
			FLinearColor Mix = Channel == 0 ? FLinearColor(0, 1, 1) : Hsv;
			Mix.B = FMath::Min(Mix.B, 1.f);
			Mix.Component(Channel) = Most * I / Steps;
			Row.Add(FromHsv(Mix));
		}
		return Row;
	};
	const FString Called = Screen + TEXT(".") + Name;
	const TSharedRef<SHorizontalBox> Row = SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ SNew(SBox).WidthOverride(96) [ Ui::Label(FText::FromString(Name), Ui::Body, Ui::Muted) ] ]
		+ SHorizontalBox::Slot().FillWidth(1)
		[
			SNew(SBox).HeightOverride(32)
			[
				SNew(SOverlay)
				+ SOverlay::Slot().VAlign(VAlign_Center).Padding(5, 0) [ SNew(SBlueprintGradient, Colors) ]
				+ SOverlay::Slot()
				[
					SNew(SSlider).Tag(FName(Called)).Style(&Pieces::Slider()).IsFocusable(false)
					.Value_Lambda([this, Channel, Most] { return FMath::Min(Hsv.Component(Channel) / Most, 1.f); })
					.OnValueChanged_Lambda([this, Channel, Most](float To)
					{
						Hsv.Component(Channel) = To * Most;
						Set(FromHsv(Hsv));
					})
					.OnMouseCaptureEnd_Lambda([this] { Done(); })
				]
			]
		];
	if (!bBright) return Row;
	// Degrees, or percent.
	const float Scale = Channel == 0 ? 1 : 100;
	Row->AddSlot().AutoWidth().Padding(8, 2, 0, 2)
	[
		SNew(SBox).WidthOverride(80)
		[ Pieces::NumberField(FName(Called + TEXT("Number")), [this, Channel, Scale] { return Hsv.Component(Channel) * Scale; }, [this, Channel, Scale](double To)
		{
			Hsv.Component(Channel) = FMath::Clamp(float(To), 0.f, Channel == 0 ? 360.f : Channel == 1 ? 100.f : Brightest) / Scale;
			Set(FromHsv(Hsv));
			Done();
		}, 1) ]
	];
	return Row;
}

void SColorMix::Read()
{
	Hsv = ToHsv(Get());
}

void SColorMix::Take(const FLinearColor& Color)
{
	Hsv = ToHsv(Color);
	Set(Color);
	Done();
}

FLinearColor SColorMix::ToHsv(const FLinearColor& Color) const
{
	return (bBright ? Color : Color.ToFColorSRGB().ReinterpretAsLinear()).LinearRGBToHSV();
}

FLinearColor SColorMix::FromHsv(const FLinearColor& Mix) const
{
	const FLinearColor Color = Mix.HSVToLinearRGB();
	return bBright ? Color : FLinearColor::FromSRGBColor(Color.ToFColor(false));
}

FString SColorMix::Code() const
{
	return Get().GetClamped().ToFColorSRGB().ToHex().Left(6);
}
