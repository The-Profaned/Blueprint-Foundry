#include "SDesignerHud.h"

#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "PlayKeys.h"
#include "PlaySettings.h"
#include "SBlueprintPieces.h"
#include "SQuickWheel.h"
#include "Framework/Application/SlateApplication.h"
#include "Rendering/DrawElements.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SConstraintCanvas.h"
#include "Widgets/Layout/SDPIScaler.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SLeafWidget.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
/** In seconds. */
constexpr float ToastTime = 8, ToastFade = 0.5f, RowTime = 1, RowFade = 0.4f;
constexpr int32 MostCosts = 10, MostIssues = 3;
constexpr float HandWidth = 300;
/** As in the helper, src/feel/session.ts. */
constexpr int32 MostMarked = 50;

/** Text on the highlight colour. */
const FLinearColor& Dark()
{
	static const FLinearColor Color = Ui::Panel.CopyWithNewOpacity(1);
	return Color;
}

FLinearColor HologramColor(EHologram Hologram)
{
	return Hologram == EHologram::Blocked ? Ui::Blocked : Hologram == EHologram::Warning ? Ui::Warning : Ui::Accent;
}

/** The same for a saved blueprint in hand. */
EHologram OfHeld(const UDesignTools& Tools)
{
	return Tools.IsBlocked() ? EHologram::Blocked : Tools.Problem().IsEmpty() ? EHologram::Valid : EHologram::Warning;
}

/** The next click keeps the connections of a blueprint in hand as they are, and doesn't place it yet. */
bool IsToFix(const UDesignTools& Tools)
{
	return Tools.HeldLines() > Tools.LockedLines();
}

bool IsWorking(EHands Mode)
{
	return Mode == EHands::Build || Mode == EHands::Dismantle || Mode == EHands::Customize;
}

TAttribute<EVisibility> When(TFunction<bool()> Is)
{
	return TAttribute<EVisibility>::CreateLambda([Is = MoveTemp(Is)] { return Is() ? EVisibility::Visible : EVisibility::Collapsed; });
}

/** Behind the compass and the hotbar: the darker the person wants it, the more. */
FLinearColor Backdrop(float Usual)
{
	return Ui::Panel.CopyWithNewOpacity(FMath::Lerp(Usual, 1.0f, float(FPlaySettings::Get().Backdrop / 10)));
}

TSharedRef<SWidget> OnPanel(FName Tag, const TAttribute<EVisibility>& Shown, const TSharedRef<SWidget>& Content, const FMargin& Padding = FMargin(12, 8))
{
	return SNew(SBorder).Tag(Tag).Visibility(Shown).BorderImage(Ui::Box()).Padding(Padding)
		.BorderBackgroundColor_Lambda([] { return FPlaySettings::Get().bHighContrast ? FLinearColor::Black : Ui::Panel; }) [ Content ];
}

TSharedRef<SWidget> KeyCap(const TAttribute<FText>& Key)
{
	return SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Raised).Padding(FMargin(8, 2)) [ Ui::Label(Key, Ui::Small, Ui::Text, true) ];
}

TSharedRef<STextBlock> Wrapped(const TAttribute<FText>& Words, float Width, int32 Size = Ui::Body, const FLinearColor& Color = Ui::Text, bool bBold = false)
{
	const TSharedRef<STextBlock> Text = Ui::Label(Words, Size, Color, bBold);
	Text->SetWrapTextAt(Width);
	return Text;
}

/** The four that move a hologram along the floor. */
FText NudgeKeys()
{
	if (FPlayKeys::IsUsual(EKeys::Up) && FPlayKeys::IsUsual(EKeys::Down) && FPlayKeys::IsUsual(EKeys::Left) && FPlayKeys::IsUsual(EKeys::Right)) return INVTEXT("Arrow keys");
	return FText::Format(INVTEXT("{0}, {1}, {2}, {3}"), FPlayKeys::Say(EKeys::Up), FPlayKeys::Say(EKeys::Left), FPlayKeys::Say(EKeys::Down), FPlayKeys::Say(EKeys::Right));
}

/** The two that turn a part. */
FText TurnKeys()
{
	if (FPlayKeys::IsUsual(EKeys::MouseScrollUp) && FPlayKeys::IsUsual(EKeys::MouseScrollDown)) return INVTEXT("Wheel");
	return FText::Format(INVTEXT("{0}, {1}"), FPlayKeys::Say(EKeys::MouseScrollDown), FPlayKeys::Say(EKeys::MouseScrollUp));
}

FText SlotKeys()
{
	return FPlayKeys::Modifier(EKeys::LeftAlt, FPlayKeys::AreSlotsUsual() ? INVTEXT("{0} + 1 to 0") : INVTEXT("{0} + a slot's key"));
}

FText TurnButtons()
{
	const FPadAction& Left = PadActions::Get("TurnLeft");
	const FPadAction& Right = PadActions::Get("TurnRight");
	const FKey L = PadActions::ButtonOf(Left), R = PadActions::ButtonOf(Right);
	return L == Left.Usual && R == Right.Usual ? INVTEXT("D-pad sideways") : FText::Format(INVTEXT("{0}, {1}"), PadActions::NameOf(L), PadActions::NameOf(R));
}

FText AndMore(int32 Count)
{
	return FText::FromString(FString::Printf(TEXT("and %d more"), Count));
}

/**
 * The ways of the world over a line at the top. North is -Y, as in the game, and what the player looks at is in
 * the middle. The width is the game's.
 * shortcut: the 100 degrees that it shows are measured from pictures of the game, its files don't say. Change it once the game is at hand.
 */
TSharedRef<SWidget> Compass(const FDesignerScreens* Screens)
{
	constexpr float Width = 800, Degrees = 100, Fade = 60;
	// Dark behind light, to show over a bright sky.
	const auto Fill = [](const FLinearColor& Color) { return SNew(SImage).Image(Pieces::Fill()).ColorAndOpacity(Color); };
	const FAnchors Middle(0.5f, 1);
	const TSharedRef<SConstraintCanvas> Ways = SNew(SConstraintCanvas)
		+ SConstraintCanvas::Slot().Anchors(Middle).Alignment(FVector2D(0.5, 1)).Offset(FMargin(0, -4, Width, 4)) [ Fill(FLinearColor(0, 0, 0, 0.3f)) ]
		+ SConstraintCanvas::Slot().Anchors(Middle).Alignment(FVector2D(0.5, 1)).Offset(FMargin(0, -5, Width, 2)) [ Fill(Ui::Text.CopyWithNewOpacity(0.6f)) ]
		+ SConstraintCanvas::Slot().Anchors(Middle).Alignment(FVector2D(0.5, 1)).Offset(FMargin(0, 0, 4, 12)) [ Fill(Ui::Accent) ];
	static const TCHAR* const Letters[] = {TEXT("E"), TEXT("S"), TEXT("W"), TEXT("N")};
	for (int32 I = 0; I < 4; ++I)
	{
		const auto Offset = [Screens, I] { return FMath::FindDeltaAngleDegrees(float(Screens->GetPawn().GetControlRotation().Yaw), I * 90.0f) * Width / Degrees; };
		const auto Color = [Offset](const FLinearColor& Of) { return TAttribute<FSlateColor>::CreateLambda([Offset, Of] { return FSlateColor(Of.CopyWithNewOpacity(Of.A * FMath::Clamp((Width / 2 - FMath::Abs(Offset())) / Fade, 0.0f, 1.0f))); }); };
		const TSharedRef<STextBlock> Letter = Ui::Label(FText::FromString(Letters[I]), Ui::Heading, Ui::Text, true);
		Letter->SetColorAndOpacity(Color(Ui::Text));
		Letter->SetShadowOffset(FVector2D(1, 1));
		Letter->SetShadowColorAndOpacity(TAttribute<FLinearColor>::CreateLambda([Shadow = Color(FLinearColor(0, 0, 0, 0.6f))] { return Shadow.Get().GetSpecifiedColor(); }));
		Ways->AddSlot().Anchors(Middle).Alignment(FVector2D(0.5, 1)).Offset(TAttribute<FMargin>::CreateLambda([Offset] { return FMargin(Offset(), -2, 0, 0); })).AutoSize(true)
		[
			SNew(SVerticalBox).Tag(FName(FString(TEXT("Hud.Compass.")) + Letters[I]))
			.Visibility(When([Offset] { return FMath::Abs(Offset()) < Width / 2; }))
			+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center) [ Letter ]
			+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 1, 0, 0) [ SNew(SBox).WidthOverride(8).HeightOverride(8) [ SNew(SImage).Image(Ui::Box()).ColorAndOpacity(Color(Ui::Text)) ] ]
		];
	}
	return Ways;
}

/**
 * With a power line in hand, over the connector pointed at: how many lines it has and takes, with a dot for
 * each. It moves in and, when no more lines fit, blinks as in the game (Widget_PoleConnections).
 */
class SPoleLines : public SConstraintCanvas
{
public:
	SLATE_BEGIN_ARGS(SPoleLines) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const FDesignerScreens* InScreens)
	{
		Screens = InScreens;
		SConstraintCanvas::Construct(SConstraintCanvas::FArguments());
		bHasCustomPrepass = true;
		AddSlot().Anchors(FAnchors(0)).Alignment(FVector2D(0.5, 1)).AutoSize(true).Offset(TAttribute<FMargin>::CreateLambda([this] { return FMargin(Place.X, Place.Y - 24 + 50 * (1 - Shown()), 0, 0); }))
		[
			SNew(SBorder).Tag("Hud.Pole").BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Panel).Padding(FMargin(12, 4, 12, 8))
			.Visibility(When([this] { return bOnScreen; }))
			.ColorAndOpacity(TAttribute<FLinearColor>::CreateLambda([this] { return FLinearColor(1, 1, 1, Shown() * (IsFull() && FMath::Fmod(Now - Since, 1.5) < 0.65 ? 0.3f : 1.0f)); }))
			[
				SNew(SVerticalBox)
				+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center)
				[
					Ui::Label(TAttribute<FText>::CreateLambda([this] { return FText::FromString(FString::Printf(TEXT("%d/%d"), Its().Lines, Its().MostLines)); }), Ui::Heading, Ui::Text, true)
				]
				+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center) [ SAssignNew(Dots, SHorizontalBox) ]
			]
		];
	}

	virtual bool CustomPrepass(float Scale) override
	{
		const bool bWas = bOnScreen;
		const FVector Before = At;
		Now = FPlatformTime::Seconds();
		const APlayerController* Player = Screens->GetPawn().GetController<APlayerController>();
		FVector2D Pixels;
		bOnScreen = Its().Mode == EHands::Build && Its().MostLines > 0 && Player && Player->ProjectWorldLocationToScreen(Its().Connector, Pixels, true);
		if (bOnScreen)
		{
			Place = Pixels / Scale;
			At = Its().Connector;
			if (!bWas || At != Before) Since = Now;
			while (Dots->NumSlots() > Its().MostLines) Dots->RemoveSlot(Dots->GetChildren()->GetChildAt(Dots->NumSlots() - 1));
			while (Dots->NumSlots() < Its().MostLines)
				Dots->AddSlot().AutoWidth().Padding(3, 0)
				[
					SNew(SBox).WidthOverride(8).HeightOverride(8)
					[
						SNew(SImage).Image(Ui::Box()).ColorAndOpacity_Lambda([this, I = Dots->NumSlots()] { return FSlateColor(I >= Its().Lines ? Ui::Line : IsFull() ? Ui::Blocked : Ui::Accent); })
					]
				];
		}
		return true;
	}

private:
	const FHandsState& Its() const { return Screens->State(); }
	bool IsFull() const { return Its().Lines >= Its().MostLines; }
	float Shown() const { return FMath::Clamp(float((Now - Since) / 0.15), 0.0f, 1.0f); }

	const FDesignerScreens* Screens = nullptr;
	TSharedPtr<SHorizontalBox> Dots;
	FVector At = FVector::ZeroVector;
	FVector2D Place = FVector2D::ZeroVector;
	double Now = 0, Since = 0;
	bool bOnScreen = false;
};

/**
 * The middle of the screen: a ring to look around and to build, a cross to dismantle, a diamond to paint. The
 * ring has a dot when E opens something. Another ring around it fills while a dismantle click is held.
 */
class SCrosshair : public SLeafWidget
{
public:
	SLATE_BEGIN_ARGS(SCrosshair) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const FDesignerScreens* InScreens) { Screens = InScreens; }
	virtual FVector2D ComputeDesiredSize(float) const override { return FVector2D(56, 56); }

	virtual int32 OnPaint(const FPaintArgs& Args, const FGeometry& AllottedGeometry, const FSlateRect& MyCullingRect, FSlateWindowElementList& OutDrawElements, int32 LayerId, const FWidgetStyle& InWidgetStyle, bool bParentEnabled) const override
	{
		const auto Ring = [&](int32 Layer, float Radius, float Share, float Thickness, const FLinearColor& Color)
		{
			constexpr int32 Steps = 40;
			const FVector2f Middle(AllottedGeometry.GetLocalSize() / 2);
			const int32 Last = FMath::Max(1, FMath::CeilToInt(Steps * Share));
			TArray<FVector2f> Points;
			Points.Reserve(Last + 1);
			for (int32 I = 0; I <= Last; ++I)
			{
				// Clockwise from the top.
				const float Angle = UE_TWO_PI * FMath::Min(Share, float(I) / Steps);
				Points.Add(Middle + FVector2f(FMath::Sin(Angle), -FMath::Cos(Angle)) * Radius);
			}
			// Slate takes the thickness in pixels.
			FSlateDrawElement::MakeLines(OutDrawElements, Layer, AllottedGeometry.ToPaintGeometry(), MoveTemp(Points), ESlateDrawEffect::None, Color * InWidgetStyle.GetColorAndOpacityTint(), true, Thickness * AllottedGeometry.Scale);
		};
		const auto Stroke = [&](int32 Layer, std::initializer_list<FVector2f> Along, float Thickness, const FLinearColor& Color)
		{
			TArray<FVector2f> Points;
			for (const FVector2f& Point : Along) Points.Add(FVector2f(AllottedGeometry.GetLocalSize() / 2) + Point);
			FSlateDrawElement::MakeLines(OutDrawElements, Layer, AllottedGeometry.ToPaintGeometry(), MoveTemp(Points), ESlateDrawEffect::None, Color * InWidgetStyle.GetColorAndOpacityTint(), true, Thickness * AllottedGeometry.Scale);
		};
		const FHandsState& State = Screens->State();
		const UDesignTools& Tools = Screens->GetPawn().GetTools();
		const FLinearColor Outline(0, 0, 0, 0.6f);
		// The dark one goes under it, so that it shows over a bright sky.
		for (const auto& [Layer, Thickness, bUnder] : {TTuple<int32, float, bool>(LayerId, 5, true), TTuple<int32, float, bool>(LayerId + 1, 2, false)})
		{
			const auto In = [&](const FLinearColor& Color) { return bUnder ? Outline : Color; };
			if (State.Mode == EHands::Dismantle)
				for (const FVector2f& Way : {FVector2f(1, 1), FVector2f(1, -1), FVector2f(-1, 1), FVector2f(-1, -1)})
					// Red over something that a click takes away.
					Stroke(Layer, {Way * 3, Way * 9}, Thickness, In(State.Cost.IsEmpty() ? FLinearColor::White : Ui::Blocked));
			else if (State.Mode == EHands::Customize) Stroke(Layer, {FVector2f(0, -8), FVector2f(8, 0), FVector2f(0, 8), FVector2f(-8, 0), FVector2f(0, -8)}, Thickness, In(FLinearColor::White));
			else Ring(Layer, 5, 1, Thickness, In(State.Mode == EHands::Build && State.Holograms > 0 ? HologramColor(State.Hologram) : Tools.IsHolding() ? HologramColor(OfHeld(Tools)) : FLinearColor::White));
		}
		if (State.Mode == EHands::Look && (Screens->bAtComputer || Screens->Machine.HasScreen())) Ring(LayerId + 1, 1, 1, 2, Ui::Accent);
		if (State.HoldProgress > 0)
		{
			Ring(LayerId, 20, 1, 7, Outline);
			Ring(LayerId + 1, 20, FMath::Min(State.HoldProgress, 1.0f), 4, Ui::Blocked);
		}
		return LayerId + 1;
	}

private:
	const FDesignerScreens* Screens = nullptr;
};
}

void SDesignerHud::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	bHasCustomPrepass = true;
	// Names and pictures of what is shown already may only be known now.
	Screens->OnCatalog.AddSPLambda(this, [this] { ShownCost.Empty(); });
	const auto Mode = [this] { return Screens->State().Mode; };
	HintText = Wrapped(FText(), 740, Ui::Small, Ui::Muted);
	MessageText = Wrapped(FText(), 640);

	const TSharedRef<SDPIScaler> All = SNew(SDPIScaler).DPIScale_Lambda([] { return FPlaySettings::Scale(FPlaySettings::Get().HudSize); });
	ChildSlot [ All ];
	All->SetContent(
		SNew(SOverlay)
		+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
		[
			SNew(SCrosshair, Screens).Tag("Hud.Crosshair").Visibility(When([this, Mode] { return Screens->GetPawn().HasBlueprint() && Mode() != EHands::Menu && !Screens->State().bSwitching; }))
		]
		+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Top).Padding(0, 24, 0, 0)
		[
			SNew(SBox).Tag("Hud.Compass").WidthOverride(800).HeightOverride(36).Visibility(When([this, Mode] { return Screens->GetPawn().HasBlueprint() && Mode() != EHands::Menu; }))
			[
				SNew(SBorder).BorderImage(Ui::Box()).Padding(0).BorderBackgroundColor_Lambda([] { return Backdrop(0); }) [ Compass(Screens) ]
			]
		]
		+ SOverlay::Slot() [ SNew(SPoleLines, Screens) ]
		+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Bottom).Padding(0, 0, 0, 16)
		[
			MakeHotbar()
		]
		+ SOverlay::Slot().HAlign(HAlign_Right).VAlign(VAlign_Bottom).Padding(0, 0, 16, 16)
		[
			MakeHand()
		]
		+ SOverlay::Slot().HAlign(HAlign_Left).VAlign(VAlign_Bottom).Padding(16, 0, 0, 16)
		[
			OnPanel("Hud.Hints", When([this, Mode]
			{
				// The tools for whole designs say there what to do next.
				const UDesignTools& Tools = Screens->GetPawn().GetTools();
				return Screens->GetPawn().HasBlueprint() && Mode() != EHands::Menu && (!Screens->bHelpHidden || (Tools.IsSelecting() && !Tools.IsHolding()));
			}), SAssignNew(KeyRows, SVerticalBox))
		]
		+ SOverlay::Slot()
		[
			SNew(SConstraintCanvas)
			+ SConstraintCanvas::Slot().Anchors(FAnchors(0.5f)).Alignment(FVector2D(0.5, 0)).Offset(FMargin(0, 36, 0, 0)).AutoSize(true)
			[
				OnPanel("Hud.Issues", When([this, Mode] { return (Mode() == EHands::Build || Screens->GetPawn().GetTools().IsHolding()) && !Screens->State().bSwitching && !Screens->PlayKeys->Ring().bOpen && IssueRows->NumSlots() > 0; }), SAssignNew(IssueRows, SVerticalBox))
			]
			+ SConstraintCanvas::Slot().Anchors(FAnchors(0.5f)).Alignment(FVector2D(0.5, 0)).Offset(FMargin(0, 36, 0, 0)).AutoSize(true)
			[
				OnPanel("Hud.Machine", When([this, Mode] { return Mode() == EHands::Look && (Screens->bAtBranch || Screens->bAtComputer || Screens->Button || Screens->Machine.HasScreen() || Screens->Machine.CanCopy); }),
					SNew(SVerticalBox)
					+ SVerticalBox::Slot().AutoHeight()
					[
						// Some lights have no screen of their own.
						SNew(SHorizontalBox).Visibility(When([this] { return Screens->bAtBranch || Screens->bAtComputer || Screens->Button || Screens->Machine.HasScreen(); }))
						+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ KeyCap(Either(FPlayKeys::Shown(EKeys::E), FPlayKeys::Button("Use"))) ]
						+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 0, 0, 0)
						[
							Ui::Label(TAttribute<FText>::CreateLambda([this]
							{
								if (Screens->bAtBranch) return INVTEXT("Take another way");
								if (Screens->bAtComputer) return INVTEXT("Name, save or clear this blueprint");
								if (const TOptional<FElevatorButton>& Button = Screens->Button)
									return Button->bCalls ? INVTEXT("Call the elevator") : FText::Format(INVTEXT("Go to {0}"), FText::FromString(Button->Floor));
								const FScreenMachine& Machine = Screens->Machine;
								static const FText Modes[] = {INVTEXT("automatic"), INVTEXT("always closed"), INVTEXT("always open")};
								if (const int32 Door = Machine.Door(); Door >= 0) return FText::Format(INVTEXT("Make this door {0} (now {1})"), Modes[(Door + 1) % 3], Modes[Door]);
								if (const auto& [Position, Count] = Machine.RailSwitch; Count > 0)
									return FText::Format(INVTEXT("Set this switch to track {0} of {1} (now {2})"), (Position + 1) % Count + 1, Count, Position + 1);
								if (!Machine.HasSettings()) return FText::Format(INVTEXT("Check {0}"), FText::FromString(Machine.Name));
								const FScreenRecipe* Recipe = Machine.Recipes.FindByPredicate([&Machine](const FScreenRecipe& Each) { return Each.Path == Machine.Recipe; });
								const FText Its = Recipe ? FText::Format(INVTEXT("Configure {0} ({1})"), FText::FromString(Machine.Name), FText::FromString(Recipe->Name)) : FText::Format(INVTEXT("Configure {0}"), FText::FromString(Machine.Name));
								return Machine.IsPaused() ? FText::Format(INVTEXT("{0}, on standby"), Its) : Its;
							}))
						]
					]
					+ SVerticalBox::Slot().AutoHeight()
					[
						SNew(SHorizontalBox).Visibility(When([this] { return Screens->Machine.CanCopy; }))
						+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0, 4, 0, 0) [ KeyCap(Either(FPlayKeys::Shown(Shortcuts::Copy), FPlayKeys::Button("Copy", INVTEXT("{1} + {0}")))) ]
						+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 4, 0, 0) [ Ui::Label(INVTEXT("Copy settings"), Ui::Small, Ui::Muted) ]
						+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(16, 4, 0, 0)
						[
							SNew(SHorizontalBox).Visibility(When([this] { return Screens->Machine.CanPaste; }))
							+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ KeyCap(Either(FPlayKeys::Shown(Shortcuts::Paste), FPlayKeys::Button("Paste", INVTEXT("{1} + {0}")))) ]
							+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 0, 0, 0) [ Ui::Label(INVTEXT("Paste settings"), Ui::Small, Ui::Muted) ]
						]
					])
			]
			// Above the hotbar, as in the game, where it covers nothing that is being built.
			+ SConstraintCanvas::Slot().Anchors(FAnchors(0.5f, 1)).Alignment(FVector2D(0.5, 1)).Offset(FMargin(0, -124, 0, 0)).AutoSize(true)
			[
				OnPanel("Hud.Hint", When([this, Mode] { return Mode() == EHands::Build && !ShownHint.IsEmpty() && !Screens->bHelpHidden && !IsChoosingMode() && !Screens->State().bSwitching; }), HintText.ToSharedRef())
			]
			+ SConstraintCanvas::Slot().Anchors(FAnchors(0.5f)).Alignment(FVector2D(0, 1)).Offset(FMargin(44, 28, 0, 0)).AutoSize(true)
			[
				OnPanel("Hud.Modes", When([this] { return IsChoosingMode(); }), SAssignNew(ModeRows, SVerticalBox), 8)
			]
		]
		+ SOverlay::Slot()
		[
			SNew(SQuickWheel, InScreens).Visibility(When([this] { return Screens->State().bSwitching; }))
		]
		// Under the compass.
		+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Top).Padding(0, 76, 0, 0)
		[
			SAssignNew(Toast, SBox)
			[
				OnPanel("Hud.Message", When([this] { return ToastOpacity > 0; }), MessageText.ToSharedRef(), FMargin(16, 12))
			]
		]);
}

TSharedRef<SWidget> SDesignerHud::MakeHotbar()
{
	const TSharedRef<STextBlock> Number = Ui::Label(TAttribute<FText>::CreateLambda([this] { return FText::AsNumber(Screens->State().Hotbar + 1); }), Ui::Title, Ui::Text, true);
	Number->SetColorAndOpacity(TAttribute<FSlateColor>::CreateLambda([this] { return FSlateColor(FMath::Lerp(Ui::Text, Dark(), RowGlow)); }));
	const TSharedRef<SHorizontalBox> Slots = SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(4, 0, 8, 0)
		[
			SNew(SVerticalBox).Tag("Hud.Row")
			+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center) [ Ui::Label(INVTEXT("Row"), Ui::Small, Ui::Muted) ]
			+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 4)
			[
				SNew(SBox).WidthOverride(44).HeightOverride(36)
				[
					SNew(SBorder).BorderImage(Ui::Box()).HAlign(HAlign_Center).VAlign(VAlign_Center).Padding(0)
					.BorderBackgroundColor_Lambda([this] { return FMath::Lerp(Ui::Raised, Ui::Accent, RowGlow); })
					[
						Number
					]
				]
			]
			+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center) [ Ui::Label(FPlayKeys::Shown(Shortcuts::NextRow, INVTEXT("{0}"), INVTEXT("Alt + wheel")), Ui::Small, Ui::Muted) ]
		];
	for (int32 I = 0; I < 10; ++I) Slots->AddSlot().AutoWidth().Padding(2, 0) [ MakeSlot(I) ];
	return SNew(SBorder).Visibility(When([this] { return Screens->GetPawn().HasBlueprint(); })).BorderImage(Ui::Box()).Padding(8)
		.BorderBackgroundColor_Lambda([] { return Backdrop(Ui::Panel.A); }) [ Slots ];
}

TSharedRef<SWidget> SDesignerHud::MakeSlot(int32 Slot)
{
	const TSharedRef<STextBlock> Key = Ui::Label(FPlayKeys::Shown(FDesignerScreens::NumberKeys()[Slot]), Ui::Small, Ui::Muted, true);
	Key->SetColorAndOpacity(TAttribute<FSlateColor>::CreateLambda([this, Slot] { return FSlateColor(SlotInHand == Slot ? Ui::Accent : Ui::Muted); }));
	const auto Item = [this, Slot]
	{
		const TArray<FHandItem>& Slots = Screens->State().Slots;
		return Slots.IsValidIndex(Slot) ? Slots[Slot] : FHandItem();
	};
	return SNew(SVerticalBox).Tag(FName(*FString::Printf(TEXT("Hud.Slot.%d"), Slot)))
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 0, 0, 2) [ Key ]
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(SBox).WidthOverride(64).HeightOverride(64)
			[
				SNew(SOverlay)
				+ SOverlay::Slot()
				[
					SNew(SImage).Image(Ui::Box()).ColorAndOpacity_Lambda([this, Slot]
					{
						const TArray<FHandItem>& Slots = Screens->State().Slots;
						const FLinearColor Usual = Slots.IsValidIndex(Slot) && !Slots[Slot].IsEmpty() ? Ui::Raised : Ui::Raised.CopyWithNewOpacity(0.4f);
						return Slot == NewSlot ? FMath::Lerp(Usual, Ui::Accent, SlotGlow) : Usual;
					})
				]
				+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center) [ Screens->Picture(TAttribute<FHandItem>::CreateLambda(Item), 56) ]
				+ SOverlay::Slot().VAlign(VAlign_Center).Padding(2)
				[
					// Without the exported pictures, a name still tells the slots apart.
					SNew(STextBlock).Font(Ui::Font(Ui::Small)).ColorAndOpacity(Ui::Text).Justification(ETextJustify::Center).WrapTextAt(60)
					.OverflowPolicy(ETextOverflowPolicy::MultilineEllipsis).Clipping(EWidgetClipping::ClipToBounds)
					.Text_Lambda([this, Item] { return Item().IsEmpty() || Screens->HasPicture(Item()) ? FText() : Screens->NameOf(Item()); })
				]
				+ SOverlay::Slot()
				[
					SNew(SImage).Image(Ui::Edge()).Visibility(When([this, Slot] { return SlotInHand == Slot; }))
				]
			]
		];
}

TSharedRef<SWidget> SDesignerHud::MakeHand()
{
	const auto Mode = [this] { return Screens->State().Mode; };
	const TSharedRef<STextBlock> Word = Ui::Label(TAttribute<FText>::CreateLambda([Mode]
	{
		// With nothing else in hand it is a saved blueprint.
		return Mode() == EHands::Build || Mode() == EHands::Look ? INVTEXT("Build") : Mode() == EHands::Dismantle ? INVTEXT("Dismantle") : INVTEXT("Customize");
	}), Ui::Heading, Ui::Text, true);
	Word->SetColorAndOpacity(TAttribute<FSlateColor>::CreateLambda([Mode]
	{
		return FSlateColor(Mode() == EHands::Build || Mode() == EHands::Look ? Ui::Accent : Mode() == EHands::Dismantle ? Ui::Blocked : Ui::Text);
	}));
	constexpr float Inside = HandWidth - 24;
	NameText = Wrapped(FText(), Inside - 60, Ui::Body, Ui::Text, true);
	FactsText = Wrapped(FText(), Inside);
	const auto Held = [this] { return InHand(); };
	return OnPanel("Hud.Hand", When([this, Mode] { return (IsWorking(Mode()) || Screens->GetPawn().GetTools().IsHolding()) && !Screens->bHelpHidden; }),
		SNew(SBox).WidthOverride(Inside)
		[
			SNew(SVerticalBox)
			+ SVerticalBox::Slot().AutoHeight()
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center) [ Word ]
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
				[
					SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Accent).Padding(FMargin(8, 2))
					.Visibility(When([this] { return Screens->State().bLocked || Screens->GetPawn().GetTools().IsLocked(); }))
					[
						Ui::Label(INVTEXT("Locked"), Ui::Small, Dark(), true)
					]
				]
			]
			+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
			[
				SNew(SHorizontalBox).Visibility(When([Held] { return !Held().IsEmpty(); }))
				+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 12, 0) [ Screens->Picture(TAttribute<FHandItem>::CreateLambda(Held), 48) ]
				+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center)
				[ NameText.ToSharedRef() ]
			]
			+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
			[
				SNew(SBox).Visibility(When([this] { return !ShownFacts.IsEmpty(); })) [ FactsText.ToSharedRef() ]
			]
			+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
			[
				SNew(SVerticalBox).Tag("Hud.Cost").Visibility(When([this] { return CostRows->NumSlots() > 0; }))
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 4)
				[
					Ui::Label(TAttribute<FText>::CreateLambda([Mode] { return Mode() == EHands::Dismantle ? INVTEXT("You get back") : INVTEXT("Cost"); }), Ui::Small, Ui::Muted)
				]
				+ SVerticalBox::Slot().AutoHeight() [ SAssignNew(CostRows, SVerticalBox) ]
			]
		], 12);
}

bool SDesignerHud::CustomPrepass(float LayoutScaleMultiplier)
{
	const double Now = FSlateApplication::Get().GetCurrentTime();
	const FHandsState& State = Screens->State();
	const UDesignTools& Tools = Screens->GetPawn().GetTools();
	const FHandItem& Held = InHand();
	SlotInHand = Held.IsEmpty() ? INDEX_NONE : State.Slots.IndexOfByPredicate([&Held](const FHandItem& Item) { return Item.bSwatch == Held.bSwatch && Item.Id == Held.Id; });
	const auto Say = [](FString& Shown, const FString& Words, STextBlock& Text)
	{
		if (Shown.Equals(Words)) return;
		Shown = Words;
		Text.SetText(FText::FromString(Words));
	};
	Say(ShownName, Tools.IsHolding() ? Held.Name : State.Name, *NameText);
	Say(ShownFacts, FactsNow(), *FactsText);

	TArray<FHandCost> Cost = Tools.IsHolding() ? Tools.HeldCost() : State.Cost;
	// A part that points at nothing has its price all the same, unless that goes by its length.
	if (const FScreenPart* Part = Screens->Catalog.Parts.Find(Held.Id); Part && State.Mode == EHands::Build && State.Holograms == 0 && Part->PerLength == 0)
		for (const FScreenCost& Each : Part->Cost) Cost.Add({Each.ItemPath, FMath::RoundToInt32(Each.Amount)});
	if (const bool bSmall = FPlaySettings::Get().bSmallCost; ShownCost != Cost || bSmallCost != bSmall)
	{
		ShownCost = MoveTemp(Cost);
		bSmallCost = bSmall;
		FillCost();
	}
	if (ShownIssues != IssuesNow() || ShownHint != State.Hint) FillIssues();
	if (ShownModes != ModesNow()) FillModes();
	FillKeys();

	if (ShownRow != State.Hotbar)
	{
		ShownRow = State.Hotbar;
		RowUntil = Now + RowTime;
	}
	// In the same row, something was put in a slot.
	else if (ShownSlots.Num() == State.Slots.Num())
		for (int32 I = 0; I < ShownSlots.Num(); ++I)
			if (ShownSlots[I] != State.Slots[I].Id)
			{
				NewSlot = I;
				SlotUntil = Now + RowTime;
			}
	ShownSlots.Reset();
	for (const FHandItem& Item : State.Slots) ShownSlots.Add(Item.Id);
	RowGlow = FMath::Clamp(float(RowUntil - Now) / RowFade, 0.0f, 1.0f);
	SlotGlow = FMath::Clamp(float(SlotUntil - Now) / RowFade, 0.0f, 1.0f);

	if (const FString& Message = Screens->GetPawn().Message; ShownMessages != Screens->GetPawn().Messages || !ShownMessage.Equals(Message))
	{
		ShownMessages = Screens->GetPawn().Messages;
		Say(ShownMessage, Message, *MessageText);
		ToastUntil = Message.IsEmpty() ? 0 : Now + ToastTime + ToastFade;
	}
	ToastOpacity = FMath::Clamp(float(ToastUntil - Now) / ToastFade, 0.0f, 1.0f);
	Toast->SetRenderOpacity(ToastOpacity);
	return true;
}

const FHandItem& SDesignerHud::InHand() const
{
	const UDesignTools& Tools = Screens->GetPawn().GetTools();
	return Tools.IsHolding() ? Tools.Held() : Screens->State().InHand;
}

const TArray<FString>& SDesignerHud::ModesNow() const
{
	const UDesignTools& Tools = Screens->GetPawn().GetTools();
	return Tools.IsHolding() ? Tools.HeldModes() : Screens->State().BuildModes;
}

int32 SDesignerHud::ModeNow() const
{
	const UDesignTools& Tools = Screens->GetPawn().GetTools();
	return Tools.IsHolding() ? Tools.HeldMode() : Screens->State().BuildMode;
}

bool SDesignerHud::IsChoosingMode() const
{
	const FHandsState& State = Screens->State();
	return ((State.Mode == EHands::Build || State.Mode == EHands::Dismantle) && State.bChoosingMode) || Screens->GetPawn().GetTools().IsChoosingMode();
}

TArray<FString> SDesignerHud::IssuesNow() const
{
	const UDesignTools& Tools = Screens->GetPawn().GetTools();
	if (!Tools.IsHolding()) return Screens->State().Issues;
	return Tools.Problem().IsEmpty() ? TArray<FString>() : TArray<FString>{Tools.Problem()};
}

FString SDesignerHud::FactsNow() const
{
	const FHandsState& State = Screens->State();
	TArray<FString, TInlineAllocator<3>> Lines;
	const UDesignTools& Tools = Screens->GetPawn().GetTools();
	if (!Tools.IsHolding() && !IsWorking(State.Mode)) return FString();
	const bool bDismantles = !Tools.IsHolding() && State.Mode == EHands::Dismantle;
	if (ModesNow().Num() > 1 && ModesNow().IsValidIndex(ModeNow())) Lines.Add((bDismantles ? TEXT("Dismantle mode: ") : TEXT("Build mode: ")) + ModesNow()[ModeNow()]);
	if (Tools.IsHolding())
	{
		if (const int32 Ends = Tools.HeldLines())
		{
			const FString Count = FString::Printf(TEXT("%d %s"), Ends, Ends == 1 ? TEXT("connection") : TEXT("connections"));
			Lines.Add(Count + (IsToFix(Tools) ? TEXT(" to fix with a click. The next click places the blueprint.") : TEXT(" fixed. The next click places the blueprint.")));
		}
		if (Tools.HeldParts() > 0) Lines.Add(FString::Printf(TEXT("%d %s"), Tools.HeldParts(), Tools.HeldParts() == 1 ? TEXT("part") : TEXT("parts")));
		return FString::Join(Lines, TEXT("\n"));
	}
	if (State.Holograms > 1) Lines.Add(FString::Printf(TEXT("%d parts with the next click"), State.Holograms));
	if (State.Length > 0) Lines.Add(FString::Printf(TEXT("%s m long"), *FString::SanitizeFloat(FMath::RoundToDouble(State.Length / 10) / 10, 0)));
	// The second mode takes down whole blueprints, and marks them by name.
	const TCHAR* const What = bDismantles && ModeNow() == 1 ? TEXT(" blueprints") : TEXT("");
	if (State.Marked.Num() > 0) Lines.Add(FString::Printf(TEXT("%d of %d%s marked%s"), State.Marked.Num(), MostMarked, What, State.Marked.Num() < MostMarked ? TEXT("") : TEXT(". Dismantle these before you mark more.")));
	if (!State.OnlyType.IsEmpty())
	{
		const FScreenPart* Part = Screens->Catalog.Parts.Find(State.OnlyType);
		// Otherwise it is the name of a blueprint, or a part that the catalog doesn't have.
		Lines.Add(TEXT("Only ") + (Part ? Part->FullName : State.OnlyType.StartsWith(TEXT("/")) ? TEXT("one kind of part") : State.OnlyType));
	}
	return FString::Join(Lines, TEXT("\n"));
}

void SDesignerHud::FillCost()
{
	CostRows->ClearChildren();
	const int32 Rows = ShownCost.Num() > MostCosts ? MostCosts - 1 : ShownCost.Num(), Words = bSmallCost ? Ui::Small : Ui::Body;
	const float Picture = bSmallCost ? 16 : 24, Apart = bSmallCost ? 0 : 2;
	for (int32 I = 0; I < Rows; ++I)
	{
		const FScreenItem* Item = Screens->Catalog.Items.Find(ShownCost[I].Item);
		CostRows->AddSlot().AutoHeight().Padding(0, Apart)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0, 0, 8, 0)
			[
				SNew(SBox).WidthOverride(Picture).HeightOverride(Picture) [ SNew(SImage).Image(Screens->Pictures->Texture(Item ? Item->Icon : FString())) ]
			]
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center) [ Ui::Label(FText::FromString(Item ? Item->Name : FString()), Words) ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 0, 0, 0) [ Ui::Label(FText::AsNumber(ShownCost[I].Amount), Words, Ui::Text, true) ]
		];
	}
	if (Rows < ShownCost.Num()) CostRows->AddSlot().AutoHeight().Padding(0, Apart) [ Ui::Label(AndMore(ShownCost.Num() - Rows), Words, Ui::Muted) ];
}

void SDesignerHud::FillIssues()
{
	ShownIssues = IssuesNow();
	ShownHint = Screens->State().Hint;
	HintText->SetText(FText::FromString(ShownHint));
	IssueRows->ClearChildren();
	// With nothing to point at, a line gives its hint as the problem too.
	const TArray<FString> Lines = ShownIssues.FilterByPredicate([this](const FString& Issue) { return !ShownHint.StartsWith(Issue); });
	for (int32 I = 0; I < FMath::Min(Lines.Num(), MostIssues); ++I)
	{
		const TSharedRef<STextBlock> Line = Wrapped(FText::FromString(Lines[I]), 440);
		Line->SetColorAndOpacity(TAttribute<FSlateColor>::CreateLambda([this] { return FSlateColor(Screens->State().Hologram == EHologram::Blocked || Screens->GetPawn().GetTools().IsBlocked() ? Ui::Blocked : Ui::Warning); }));
		IssueRows->AddSlot().AutoHeight().HAlign(HAlign_Center) [ Line ];
	}
	if (Lines.Num() > MostIssues) IssueRows->AddSlot().AutoHeight().HAlign(HAlign_Center) [ Ui::Label(AndMore(Lines.Num() - MostIssues), Ui::Small, Ui::Muted) ];
}

void SDesignerHud::FillModes()
{
	ShownModes = ModesNow();
	ModeRows->ClearChildren();
	for (int32 I = 0; I < ShownModes.Num(); ++I)
	{
		const auto IsCurrent = [this, I] { return ModeNow() == I; };
		const TSharedRef<STextBlock> Name = Ui::Label(FText::FromString(ShownModes[I]), Ui::Heading);
		Name->SetColorAndOpacity(TAttribute<FSlateColor>::CreateLambda([IsCurrent] { return FSlateColor(IsCurrent() ? Dark() : Ui::Text); }));
		ModeRows->AddSlot().AutoHeight()
		[
			SNew(SBox).MinDesiredWidth(160)
			[
				SNew(SBorder).BorderImage(Ui::Box()).Padding(FMargin(12, 4))
				.BorderBackgroundColor_Lambda([IsCurrent] { return IsCurrent() ? Ui::Accent : FLinearColor::Transparent; })
				[
					Name
				]
			]
		];
	}
	ModeRows->AddSlot().AutoHeight().Padding(12, 8, 12, 0) [ Ui::Label(Either(FPlayKeys::Shown(EKeys::R, INVTEXT("Turn the wheel, then let go of {0}")), INVTEXT("Right stick up or down, then let go")), Ui::Small, Ui::Muted) ];
}

TAttribute<FText> SDesignerHud::Either(const TAttribute<FText>& Key, const TAttribute<FText>& Button) const
{
	return TAttribute<FText>::CreateLambda([this, Key, Button] { return Screens->PlayKeys->IsPad() ? Button.Get() : Key.Get(); });
}

void SDesignerHud::FillKeys()
{
	const FHandsState& State = Screens->State();
	// Belts, beams and begun rows are the ones with a hint.
	const UDesignTools& Tools = Screens->GetPawn().GetTools();
	const bool bHolds = Tools.IsHolding(), bToFix = bHolds && IsToFix(Tools), bLocked = State.bLocked || Tools.IsLocked();
	const bool bWhole = State.Hint.IsEmpty(), bModes = ModesNow().Num() > 1, bFilter = !State.OnlyType.IsEmpty();
	const bool bStarts = !State.bStarted && (!bWhole || State.BuildMode > 0);
	const bool bPad = Screens->PlayKeys->IsPad();
	const bool bAny = Tools.NumSelected() > 0;
	const uint32 Keys = uint32(State.Mode) | State.bTakesBlueprint << 17 | bAny << 16 | Tools.IsCarrying() << 15 | (bModes && ModeNow() == 1) << 14 | bToFix << 13 | bHolds << 12 | bPad << 11 | Tools.IsSelecting() << 10 | bWhole << 4 | bModes << 5 | bFilter << 6 | bStarts << 7 | State.bStarted << 8 | bLocked << 9;
	if (Keys == ShownKeys) return;
	ShownKeys = Keys;
	KeyRows->ClearChildren();
	// The names on an Xbox controller. What has no button isn't listed while one is used.
	const auto Add = [this, bPad](const TAttribute<FText>& Key, const TAttribute<FText>& Does, const TAttribute<FText>& Button = {})
	{
		if (bPad && !Button.IsSet()) return;
		KeyRows->AddSlot().AutoHeight().Padding(0, 2)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth()
			[
				SNew(SBox).MinDesiredWidth(104).HAlign(HAlign_Left)
				[
					KeyCap(bPad ? Button : Key)
				]
			]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 0, 0, 0) [ Ui::Label(Does, Ui::Small, Ui::Muted) ]
		];
	};
	using K = FPlayKeys;
	const TAttribute<FText> None, Hold = K::Shown(EKeys::LeftMouseButton, INVTEXT("Hold {0}"), INVTEXT("Hold click")), Click = K::Shown(EKeys::LeftMouseButton, INVTEXT("{0}"), INVTEXT("Click")),
		Turning = TAttribute<FText>::CreateStatic(&TurnKeys), Slots = TAttribute<FText>::CreateStatic(&SlotKeys);
	const auto AddLocking = [&Add, bLocked, bPad]
	{
		Add(FPlayKeys::Shown(EKeys::H), bLocked ? INVTEXT("Unlock") : INVTEXT("Lock in place"), K::Button("Lock", INVTEXT("Hold {0}")));
		if (bLocked && bPad) Add(FText(), K::Button("Height", INVTEXT("Nudge, with {0} for height")), INVTEXT("D-pad"));
		else if (bLocked) Add(TAttribute<FText>::CreateStatic(&NudgeKeys), TAttribute<FText>::CreateLambda([] { return FText::Format(INVTEXT("Nudge, {0} and {1} for height"), FPlayKeys::Say(EKeys::PageUp), FPlayKeys::Say(EKeys::PageDown)); }));
	};
	const TAttribute<FText> Fine = bLocked ? K::Button("Half", INVTEXT("Hold {0}")) : K::Button("LineUp"), Control = K::Shown(EKeys::LeftControl, INVTEXT("{0}"), INVTEXT("Ctrl"));
	// A controller's button can turn it on and off.
	const auto LiningUp = [this, bLocked](const FText& Does)
	{
		return bLocked ? INVTEXT("Nudge half a meter") : TAttribute<FText>::CreateLambda([this, Does] { return Screens->PlayKeys->IsLiningUp() ? FText::Format(INVTEXT("{0} (on)"), Does) : Does; });
	};
	if (bHolds)
	{
		Add(Click, bToFix ? INVTEXT("Fix the connections") : INVTEXT("Place"), K::Button("Place"));
		Add(Turning, INVTEXT("Turn"), bLocked ? None : TAttribute<FText>::CreateStatic(&TurnButtons));
		if (bModes) Add(K::Shown(EKeys::R), INVTEXT("Build mode, hold for the list"), bLocked ? None : K::Button("Mode"));
		Add(K::Shown(EKeys::E), INVTEXT("The next one, hold for the wheel"), bLocked ? None : K::Button("Similar"));
		AddLocking();
		Add(Control, LiningUp(INVTEXT("Finer steps")), Fine);
		Add(Slots, INVTEXT("Keep in the hotbar"));
		Add(K::Shown(Shortcuts::Undo), INVTEXT("Undo"), K::Button("Undo"));
		Add(K::Shown(EKeys::RightMouseButton), INVTEXT("Back to the blueprints"), K::Button("Back"));
	}
	else if (Tools.IsSelecting())
	{
		KeyRows->AddSlot().AutoHeight() [ Wrapped(TAttribute<FText>::CreateLambda([&Tools] { return FText::FromString(Tools.Title()); }), HandWidth, Ui::Heading, Ui::Accent, true) ];
		// For a controller there is a list, as for everything else.
		const TSharedRef<STextBlock> Hint = Wrapped(TAttribute<FText>::CreateLambda([&Tools, bPad] { return FText::FromString(bPad ? Tools.Problem() : Tools.Hint()); }), HandWidth, Ui::Small, Ui::Muted);
		if (bPad) Hint->SetVisibility(When([&Tools] { return !Tools.Problem().IsEmpty(); }));
		KeyRows->AddSlot().AutoHeight().Padding(0, 4, 0, bPad ? 6 : 0) [ Hint ];
		if (!bPad) return;
		if (Tools.IsCarrying())
		{
			Add(None, INVTEXT("Put them down"), K::Button("Place"));
			if (!bLocked) Add(None, INVTEXT("Turn"), TAttribute<FText>::CreateStatic(&TurnButtons));
			AddLocking();
			Add(None, LiningUp(INVTEXT("Finer steps")), Fine);
			Add(None, INVTEXT("Put them back"), K::Button("Back"));
			return;
		}
		Add(None, INVTEXT("Select a part, or sweep over several"), K::Button("Select"));
		Add(None, INVTEXT("Add parts, or take them away"), K::Button("SelectMore", INVTEXT("Hold {0}")));
		Add(None, INVTEXT("Select every part"), K::Button("SelectAll"));
		Add(None, INVTEXT("Select all of this kind"), K::Button("SelectKind"));
		if (bAny)
		{
			Add(None, INVTEXT("Move them"), K::Button("Move"));
			Add(None, INVTEXT("Copy them"), K::Button("Duplicate"));
			Add(None, INVTEXT("Remove them"), K::Button("Remove", INVTEXT("Hold {0}")));
		}
		Add(None, PadActions::Say(INVTEXT("A cursor for the panel, {Cancel} goes back")), K::Button("Panel"));
		Add(None, INVTEXT("Undo"), K::Button("Undo"));
		Add(None, INVTEXT("Stop selecting"), K::Button("Selecting"));
		return;
	}
	else switch (State.Mode)
	{
	case EHands::Look:
		Add(K::Shown(EKeys::Q), INVTEXT("Build menu"), K::Button("Menu"));
		// Only a controller has it.
		if (bPad) Add(None, INVTEXT("The hotbar as a ring"), K::Button("Hotbar", INVTEXT("Hold {0}")));
		Add(FPlayKeys::Shown(EKeys::X), INVTEXT("Customizer"));
		Add(FPlayKeys::Shown(EKeys::N), INVTEXT("Quick search, and sums"));
		Add(K::Shown(EKeys::F), INVTEXT("Dismantle"), K::Button("Dismantling"));
		Add(K::Shown(EKeys::MiddleMouseButton), INVTEXT("Take the same part"), K::Button("SampleFirst", INVTEXT("{1} + {0}")));
		Add(FPlayKeys::Shown(EKeys::V), INVTEXT("Select parts, and change them together"), K::Button("Selecting"));
		Add(FPlayKeys::Shown(EKeys::SpaceBar, INVTEXT("{0} twice")), INVTEXT("Fly, or stop flying"), K::Button("Jump", INVTEXT("{0} twice")));
		Add(K::Shown(Shortcuts::Undo), INVTEXT("Undo"), K::Button("Undo"));
		Add(K::Shown(Shortcuts::Save), INVTEXT("Save"), K::Button("Save", INVTEXT("Hold {0}")));
		Add(FPlayKeys::Shown(EKeys::O), INVTEXT("Blueprints"), INVTEXT("Menu"));
		break;
	case EHands::Build:
		Add(Click, bStarts ? INVTEXT("Set the start") : INVTEXT("Place"), K::Button("Place"));
		// The hint of a line says what the wheel does. A begun row doesn't turn.
		if (bWhole) Add(Turning, INVTEXT("Turn"), bLocked ? None : TAttribute<FText>::CreateStatic(&TurnButtons));
		if (bModes) Add(K::Shown(EKeys::R), INVTEXT("Build mode, hold for the list"), bLocked ? None : K::Button("Mode"));
		Add(K::Shown(EKeys::E), INVTEXT("Similar part, hold for the wheel"), bLocked ? None : K::Button("Similar"));
		// A begun row or height can't be locked. The second end of a line can, but looks the same from here.
		if (bWhole || bStarts || bLocked) AddLocking();
		Add(Control, LiningUp(INVTEXT("Line up with other parts")), Fine);
		Add(Slots, INVTEXT("Keep in the hotbar"));
		Add(K::Shown(EKeys::RightMouseButton), State.bStarted ? INVTEXT("Drop the start") : INVTEXT("Back to the build menu"), K::Button("Back"));
		break;
	case EHands::Dismantle:
		Add(Hold, INVTEXT("Dismantle"), K::Button("Dismantle", INVTEXT("Hold {0}")));
		Add(K::Shown(EKeys::LeftControl, INVTEXT("Hold {0}"), INVTEXT("Hold Ctrl")), INVTEXT("Mark several"), K::Button("Several", INVTEXT("Hold {0}")));
		if (bModes) Add(K::Shown(EKeys::R), INVTEXT("Dismantle mode, hold for the list"), K::Button("DismantleMode"));
		// In the second mode it is about blueprints.
		Add(K::Shown(EKeys::G), bModes && ModeNow() == 1 ? (bFilter ? INVTEXT("Every blueprint") : INVTEXT("Only this blueprint")) : bFilter ? INVTEXT("Every kind of part") : INVTEXT("Only this kind of part"), K::Button("DismantleOnly"));
		if (State.bTakesBlueprint) Add(K::Shown(EKeys::MiddleMouseButton), INVTEXT("Take this blueprint"), K::Button("Sample"));
		Add(K::Shown(Shortcuts::Undo), INVTEXT("Undo"), K::Button("Undo"));
		Add(K::Shown(EKeys::F), INVTEXT("Stop"), K::Button("Dismantling"));
		break;
	case EHands::Customize:
		Add(Click, INVTEXT("Apply, hold for more parts"), K::Button("Paint"));
		Add(K::Shown(EKeys::E), INVTEXT("The next one, hold for the wheel"), K::Button("Similar"));
		Add(K::Shown(EKeys::G), bFilter ? INVTEXT("Every kind of part") : INVTEXT("Only this kind of part"), K::Button("PaintOnly"));
		Add(Slots, INVTEXT("Keep in the hotbar"));
		Add(K::Shown(Shortcuts::Undo), INVTEXT("Undo"), K::Button("Undo"));
		Add(K::Shown(EKeys::RightMouseButton), INVTEXT("Back to the customizer"), K::Button("PaintBack"));
		break;
	default:
		break;
	}
	Add(FPlayKeys::Shown(EKeys::T), INVTEXT("Hide this help"), K::Button("Help"));
}
