#include "SHotbarRing.h"

#include "DesignerScreens.h"
#include "Framework/Application/SlateApplication.h"
#include "PlayKeys.h"
#include "PlaySettings.h"
#include "SBlueprintPieces.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SConstraintCanvas.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
constexpr float TileSize = 96, Radius = 230, TileWithName = 124, RadiusWithNames = 290, MiddleWidth = 240;
/** The game's grows to its size in this many seconds. */
constexpr float GrowTime = 0.1f, SmallAtFirst = 0.7f;
}

void SHotbarRing::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	const TSharedRef<SConstraintCanvas> Ring = SNew(SConstraintCanvas);
	const int32 Slots = FDesignerScreens::NumberKeys().Num();
	const auto Names = [] { return FPlaySettings::Get().bNamesInWheels; };
	for (int32 I = 0; I < Slots; ++I)
	{
		// Clockwise from the top.
		const float Angle = I * UE_TWO_PI / Slots;
		const auto IsPointedAt = [this, I] { return Screens->PlayKeys->Ring().Slot == I; };
		Ring->AddSlot().Anchors(FAnchors(0.5f)).Alignment(FVector2D(0.5))
		.Offset(TAttribute<FMargin>::CreateLambda([Names, Angle] { const float Size = Names() ? TileWithName : TileSize, Away = Names() ? RadiusWithNames : Radius; return FMargin(FMath::Sin(Angle) * Away, -FMath::Cos(Angle) * Away, Size, Size); }))
		[
			SNew(SOverlay).Tag(FName(*FString::Printf(TEXT("Ring.%d"), I)))
			+ SOverlay::Slot()
			[
				SNew(SImage).Image(Ui::Box()).ColorAndOpacity_Lambda([IsPointedAt] { return IsPointedAt() ? Ui::Line : Ui::Raised; })
			]
			+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
			[
				Pieces::Named(Screens->Picture(TAttribute<FHandItem>::CreateLambda([this, I] { return ItemIn(I); }), 72),
					TAttribute<FText>::CreateLambda([this, Names, I] { return Names() ? Screens->NameOf(ItemIn(I)) : FText(); }), TileWithName)
			]
			+ SOverlay::Slot().HAlign(HAlign_Left).VAlign(VAlign_Top).Padding(8, 4) [ Ui::Label(FText::AsNumber(I + 1), Ui::Small, Ui::Muted, true) ]
			+ SOverlay::Slot()
			[
				SNew(SImage).Image_Lambda([IsPointedAt] { return Ui::Edge(IsPointedAt()); })
			]
		];
	}
	const auto Line = [](const TAttribute<FText>& Words, int32 Size, const FLinearColor& Color, bool bBold = false)
	{
		const TSharedRef<STextBlock> Text = Ui::Label(Words, Size, Color, bBold);
		Text->SetWrapTextAt(MiddleWidth);
		Text->SetJustification(ETextJustify::Center);
		return Text;
	};
	const TAttribute<FText> LetGo = FPlayKeys::Button("Hotbar", INVTEXT("Let go of {0} to take it")), Puts = PadActions::Say(INVTEXT("{Select} puts it there, {Cancel} goes back"));
	const TSharedRef<SOverlay> Grows = SNew(SOverlay)
		+ SOverlay::Slot() [ Ring ]
		+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
		[
			SNew(SBorder).Tag("Ring.Middle").BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Raised).Padding(12)
			[
				SNew(SVerticalBox)
				+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center) [ Line(TAttribute<FText>::CreateSP(this, &SHotbarRing::Middle), Ui::Heading, Ui::Text, true) ]
				+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 4, 0, 0)
				[ Line(TAttribute<FText>::CreateLambda([this] { return FText::Format(INVTEXT("Row {0}, D-pad left or right for another"), Screens->State().Hotbar + 1); }), Ui::Small, Ui::Muted) ]
				+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 4, 0, 0)
				[ Line(TAttribute<FText>::CreateLambda([this, LetGo, Puts] { return Screens->PlayKeys->Ring().ToPlace.IsEmpty() ? LetGo.Get() : Puts.Get(); }), Ui::Small, Ui::Muted) ]
			]
		];
	ChildSlot
	[
		SNew(SOverlay)
		// Over the menu the slots would be lost among its parts.
		+ SOverlay::Slot()
		[
			SNew(SImage).Image(Pieces::Fill()).ColorAndOpacity(Ui::Shade).Visibility_Lambda([this] { return Screens->PlayKeys->Ring().ToPlace.IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible; })
		]
		+ SOverlay::Slot() [ Grows ]
	];
	Grows->SetRenderTransformPivot(FVector2D(0.5));
	Grows->SetRenderTransform(TAttribute<TOptional<FSlateRenderTransform>>::CreateLambda([this]
	{
		const float Open = (FSlateApplication::Get().GetCurrentTime() - Screens->PlayKeys->Ring().Since) / GrowTime;
		return TOptional<FSlateRenderTransform>(FSlateRenderTransform(FMath::Lerp(SmallAtFirst, 1.0f, FMath::Clamp(Open, 0.0f, 1.0f))));
	}));
}

FHandItem SHotbarRing::ItemIn(int32 Slot) const
{
	const TArray<FHandItem>& Slots = Screens->State().Slots;
	return Slots.IsValidIndex(Slot) ? Slots[Slot] : FHandItem();
}

FText SHotbarRing::Middle() const
{
	const FPlayKeys::FRing& Ring = Screens->PlayKeys->Ring();
	const FHandItem& ToPlace = Ring.ToPlace;
	if (!ToPlace.IsEmpty()) return FText::Format(Ring.Slot == INDEX_NONE ? INVTEXT("Point at a slot for {0} with the right stick") : INVTEXT("{0} in slot {1}"), Screens->NameOf(ToPlace), Ring.Slot + 1);
	if (Ring.Slot == INDEX_NONE) return INVTEXT("Point at a slot with the right stick");
	const FHandItem Item = ItemIn(Ring.Slot);
	return Item.IsEmpty() ? INVTEXT("Empty") : Screens->NameOf(Item);
}
