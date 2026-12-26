#include "SQuickWheel.h"

#include "Algo/Compare.h"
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
constexpr float TileSize = 84, TileStep = 92, SmallestRing = 210;
/** Tiles with a name are so large that their corners would meet, unless they are this far apart. Smaller than this share, the names don't fit. */
constexpr float TileWithName = 120, StepWithName = 170, SmallestWithName = 0.8f;
/**
 * The largest ring that fits on the screen. With more tiles than that, they get smaller.
 * shortcut: a hundred saved blueprints are 28 units wide each, show them in pages when someone sorts that many into one place.
 */
constexpr float LargestRing = 450;
/** The room between two groups, in tiles. */
constexpr float GroupGap = 0.5f;
/** Closer to the middle than this, nothing is pointed at. */
constexpr float QuietMiddle = 60;
}

void SQuickWheel::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	bHasCustomPrepass = true;
	const auto Either = [this](const FKey& Click, const TAttribute<FText>& Button)
	{
		return TAttribute<FText>::CreateLambda([this, Click, Button] { return Screens->PlayKeys->IsPad() ? Button.Get() : FPlayKeys::Say(Click, INVTEXT("{0}: ")); });
	};
	const auto Line = [this](const TAttribute<FText>& Click, FString FDesignerScreens::* Material)
	{
		return SNew(STextBlock).Font(Ui::Font(Ui::Small)).ColorAndOpacity(Ui::Muted).Justification(ETextJustify::Center)
			.Visibility_Lambda([this, Material] { return (Screens->*Material).IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible; })
			.Text_Lambda([this, Click, Material] { return FText::FromString(Click.Get().ToString() + Screens->*Material); });
	};
	const TSharedRef<STextBlock> Name = Ui::Label(TAttribute<FText>::CreateSP(this, &SQuickWheel::Middle), Ui::Heading, Ui::Text, true);
	Name->SetWrapTextAt(220);
	Name->SetJustification(ETextJustify::Center);
	ChildSlot
	[
		SNew(SOverlay)
		+ SOverlay::Slot() [ SAssignNew(Ring, SConstraintCanvas) ]
		+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
		[
			SNew(SBorder).Tag("Wheel.Middle").BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Panel).Padding(12)
			[
				SNew(SVerticalBox)
				+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center) [ Name ]
				+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 4, 0, 0) [ Line(INVTEXT("Material: "), &FDesignerScreens::WheelMaterial) ]
				+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 8, 0, 0) [ Line(Either(EKeys::LeftMouseButton, PadActions::Say(INVTEXT("{RT}: "))), &FDesignerScreens::MaterialBefore) ]
				+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center) [ Line(Either(EKeys::RightMouseButton, PadActions::Say(INVTEXT("{RS}: "))), &FDesignerScreens::MaterialAfter) ]
			]
		]
	];
}

bool SQuickWheel::CustomPrepass(float LayoutScaleMultiplier)
{
	TArray<FSimilar> Now;
	for (const TArray<FSimilar>& Group : Screens->State().Similar) Now.Append(Group);
	const FPlaySettings& Play = FPlaySettings::Get();
	if (bNames != Play.bNamesInWheels || HudSize != Play.HudSize || !Algo::Compare(Now, Shown, [](const FSimilar& A, const FSimilar& B) { return A.Item.Id == B.Item.Id; })) Fill();
	if (!Shown.IsValidIndex(Pointed)) Pointed = INDEX_NONE;
	return true;
}

void SQuickWheel::Tick(const FGeometry& Geometry, const double Time, const float DeltaSeconds)
{
	const FVector2f Mouse = FVector2f(Geometry.AbsoluteToLocal(FSlateApplication::Get().GetCursorPos())) - FVector2f(Geometry.GetLocalSize()) / 2;
	Pointed = INDEX_NONE;
	if (Mouse.Size() >= QuietMiddle)
	{
		const float Angle = FMath::Atan2(Mouse.X, -Mouse.Y);
		float Least = MAX_flt;
		for (int32 I = 0; I < Angles.Num(); ++I)
			if (const float Off = FMath::Abs(FMath::FindDeltaAngleRadians(Angles[I], Angle)); Off < Least)
			{
				Least = Off;
				Pointed = I;
			}
	}
	Screens->Hands().Pick = Pointed == INDEX_NONE ? FHandItem() : Shown[Pointed].Item;
}

void SQuickWheel::Fill()
{
	const TArray<TArray<FSimilar>>& Groups = Screens->State().Similar;
	bNames = FPlaySettings::Get().bNamesInWheels;
	HudSize = FPlaySettings::Get().HudSize;
	Shown.Reset();
	Angles.Reset();
	Ring->ClearChildren();
	float Places = Groups.Num() > 1 ? Groups.Num() * GroupGap : 0;
	for (const TArray<FSimilar>& Group : Groups) Places += Group.Num();
	if (Places == 0) return;

	const float Largest = LargestRing / FMath::Max(1.0f, FPlaySettings::Scale(HudSize));
	const bool bNamed = bNames && Places * StepWithName * SmallestWithName <= Largest * UE_TWO_PI;
	const float Size = bNamed ? TileWithName : TileSize, Step = bNamed ? StepWithName : TileStep, Radius = FMath::Clamp(Places * Step / UE_TWO_PI, SmallestRing, Largest);
	const float Scale = FMath::Min(1.f, Radius * UE_TWO_PI / (Places * Step)), Tile = Size * Scale;
	float Place = 0;
	for (const TArray<FSimilar>& Group : Groups)
	{
		for (const FSimilar& One : Group)
		{
			const int32 I = Shown.Add(One);
			const float Angle = Angles.Add_GetRef(Place++ * UE_TWO_PI / Places);
			Ring->AddSlot().Anchors(FAnchors(0.5f)).Alignment(FVector2D(0.5)).Offset(FMargin(FMath::Sin(Angle) * Radius, -FMath::Cos(Angle) * Radius, Tile, Tile))
			[
				SNew(SOverlay).Tag(FName(*FString::Printf(TEXT("Wheel.%d"), I)))
				+ SOverlay::Slot()
				[
					SNew(SImage).Image(Ui::Box()).ColorAndOpacity_Lambda([this, I] { return Pointed == I ? Ui::Line : Ui::Panel; })
				]
				+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center) [ bNamed ? Pieces::Named(Screens->Picture(One.Item, 72 * Scale), FText::FromString(One.Name), Tile) : Screens->Picture(One.Item, 72 * Scale) ]
				+ SOverlay::Slot()
				[
					SNew(SImage).Image(Ui::Edge()).Visibility_Lambda([this, I] { return Pointed == I ? EVisibility::Visible : EVisibility::Collapsed; })
				]
			];
		}
		Place += GroupGap;
	}
}

FText SQuickWheel::Middle() const
{
	return Pointed == INDEX_NONE ? Screens->PlayKeys->IsPad() ? INVTEXT("Point at one with the right stick, then let go") : FPlayKeys::Say(EKeys::E, INVTEXT("Point at one, then let go of {0}")) : FText::FromString(Shown[Pointed].Name);
}
