#include "DesignPanel.h"

#include "Brushes/SlateNoResource.h"
#include "DesignTools.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "InputCoreTypes.h"
#include "PlaySettings.h"
#include "Screens/PlayKeys.h"
#include "Screens/ScreenStyle.h"
#include "SDesignOutline.h"
#include "Styling/SlateTypes.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SComboButton.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Input/SSpinBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

// Named, because Unreal may compile several files as one.
namespace DesignPanel
{
constexpr float Width = 340;
constexpr int32 KindsShown = 4;
/** The number fields accept this many metres. Farther out is a typing mistake. */
constexpr double Farthest = 1000;

const FLinearColor Good(0.45f, 0.8f, 0.5f);

struct FOption
{
	FString Id;
	FString Text;
};
using FPick = TFunction<void(const FString&)>;

/** A number field that looks like the text fields of the screens. */
const FSpinBoxStyle& NumberLook()
{
	static const FSpinBoxStyle Style = FSpinBoxStyle()
		.SetBackgroundBrush(Ui::Field().BackgroundImageNormal).SetHoveredBackgroundBrush(Ui::Field().BackgroundImageHovered)
		.SetActiveBackgroundBrush(Ui::Field().BackgroundImageFocused)
		.SetActiveFillBrush(FSlateNoResource()).SetInactiveFillBrush(FSlateNoResource()).SetHoveredFillBrush(FSlateNoResource())
		.SetArrowsImage(FSlateNoResource()).SetForegroundColor(Ui::Text).SetTextPadding(FMargin(8, 4));
	return Style;
}

FText Say(const FString& Text) { return FText::FromString(Text); }

TSharedRef<STextBlock> Write(const TAttribute<FText>& Text, const FLinearColor& Color = Ui::Muted, int32 Size = Ui::Body, bool bBold = false)
{
	return SNew(STextBlock)
		.Text(Text)
		.Font(Ui::Font(Size, bBold))
		.ColorAndOpacity(FSlateColor(Color))
		.AutoWrapText(true);
}

TSharedRef<SWidget> Heading(const TCHAR* Text)
{
	return SNew(SBox).Padding(FMargin(0, 14, 0, 4))[Write(Say(Text), Ui::Text, Ui::Heading, true)];
}

/** The buttons don't take the keyboard, so the person can fly on right after a click. */
TSharedRef<SWidget> Button(const TCHAR* Text, TFunction<void()> OnClick, const TCHAR* Tip = TEXT(""))
{
	return SNew(SButton)
		.ButtonStyle(&Ui::Button())
		.ContentPadding(0)
		.HAlign(HAlign_Center)
		.IsFocusable(false)
		.ToolTip(*Tip ? TSharedPtr<IToolTip>(Ui::Tip(Say(Tip))) : nullptr)
		.OnClicked_Lambda([OnClick]
		{
			OnClick();
			return FReply::Handled();
		})
		[Write(Say(Text), Ui::Text)];
}

TSharedRef<SWidget> Row(const FString& Label, const TSharedRef<SWidget>& Field)
{
	return SNew(SBox).Padding(FMargin(0, 2))
	[
		SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().FillWidth(0.45f).VAlign(VAlign_Center).Padding(FMargin(0, 0, 8, 0))[Write(Say(Label))]
		+ SHorizontalBox::Slot().FillWidth(0.55f).VAlign(VAlign_Center)[Field]
	];
}

TSharedRef<SWidget> Beside(const TSharedRef<SWidget>& Left, const TSharedRef<SWidget>& Right)
{
	return SNew(SBox).Padding(FMargin(0, 4, 0, 0))
	[
		SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().FillWidth(1).Padding(FMargin(0, 0, 3, 0))[Left]
		+ SHorizontalBox::Slot().FillWidth(1).Padding(FMargin(3, 0, 0, 0))[Right]
	];
}

/** A button that opens a list. Long lists get a search field. */
TSharedRef<SWidget> Dropdown(const TAttribute<FText>& Current, const TArray<FOption>& Options, const FPick& OnPick)
{
	const TSharedRef<TWeakPtr<SComboButton>> Self = MakeShared<TWeakPtr<SComboButton>>();
	const FPick Pick = [Self, OnPick](const FString& Id)
	{
		if (const TSharedPtr<SComboButton> Combo = Self->Pin()) Combo->SetIsOpen(false);
		OnPick(Id);
	};

	auto MakeMenu = [Self, Options, Pick]() -> TSharedRef<SWidget>
	{
		const TSharedRef<SScrollBox> List = SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar());
		const TSharedRef<TArray<FOption>> Found = MakeShared<TArray<FOption>>();
		const auto Fill = [List, Found, Options, Pick](const FString& Search)
		{
			List->ClearChildren();
			Found->Reset();
			for (const FOption& Option : Options)
			{
				if (!Search.IsEmpty() && !Option.Text.Contains(Search)) continue;
				Found->Add(Option);
				const FString Id = Option.Id;
				List->AddSlot()
				[
					SNew(SButton)
					.Tag(FName(*(TEXT("Panel.Option.") + Option.Text)))
					.ButtonStyle(&Ui::Button())
					.ContentPadding(0)
					.HAlign(HAlign_Left)
					.IsFocusable(false)
					.OnClicked_Lambda([Pick, Id]
					{
						Pick(Id);
						return FReply::Handled();
					})
					[Write(Say(Option.Text), Ui::Text)]
				];
			}
			if (Found->IsEmpty()) List->AddSlot().Padding(FMargin(8, 4))[Write(Say(TEXT("Nothing found.")))];
		};
		Fill(FString());

		const TSharedRef<SVerticalBox> Menu = SNew(SVerticalBox);
		if (Options.Num() > 8)
		{
			const TSharedRef<SEditableTextBox> Search = SNew(SEditableTextBox).Style(&Ui::Field())
				.HintText(Say(TEXT("Search")))
				.OnTextChanged_Lambda([Fill](const FText& Text) { Fill(Text.ToString().TrimStartAndEnd()); })
				.OnTextCommitted_Lambda([Found, Pick](const FText&, ETextCommit::Type How)
				{
					if (How != ETextCommit::OnEnter || Found->IsEmpty()) return;
					const FString First = (*Found)[0].Id;
					Pick(First);
				});
			Menu->AddSlot().AutoHeight().Padding(FMargin(0, 0, 0, 4))[Search];
			if (const TSharedPtr<SComboButton> Combo = Self->Pin()) Combo->SetMenuContentWidgetToFocus(Search);
		}
		Menu->AddSlot().AutoHeight()[SNew(SBox).MaxDesiredHeight(320)[List]];
		return SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Panel.CopyWithNewOpacity(1)).Padding(FMargin(4))[SNew(SBox).MinDesiredWidth(180)[Menu]];
	};

	const TSharedRef<SComboButton> Combo = SNew(SComboButton)
		.ButtonStyle(&Ui::Button())
		.ContentPadding(0)
		.OnGetMenuContent_Lambda(MoveTemp(MakeMenu))
		.ButtonContent()[Write(Current, Ui::Text)];
	*Self = Combo;
	return Combo;
}

template <typename T>
TSharedRef<SSpinBox<T>> Number(T Value, T Min, T Max, TFunction<void(T)> OnCommit)
{
	return SNew(SSpinBox<T>).Style(&NumberLook()).Font(Ui::Font())
		.Value(Value)
		.MinValue(TOptional<T>(Min))
		.MaxValue(TOptional<T>(Max))
		.EnableSlider(false)
		.MaxFractionalDigits(TOptional<int32>(3))
		.OnValueCommitted_Lambda([OnCommit](T Next, ETextCommit::Type) { OnCommit(Next); });
}

/** Changes smaller than this, in metres or degrees, are only the rounding of what a field shows. */
constexpr double Rounding = 0.0005;

/** A field for something about the only selected part. It is gone when Read has nothing to show. */
TSharedRef<SWidget> ExactRow(const TCHAR* Label, TFunction<TOptional<double>()> Read, TFunction<void(double)> OnChange, TFunction<double()> Min, TFunction<double()> Max)
{
	const TSharedRef<SSpinBox<double>> Field = SNew(SSpinBox<double>).Style(&NumberLook()).Font(Ui::Font())
		.Value_Lambda([Read]
		{
			// A hair below zero would show as -0.
			const double Shown = FMath::RoundToDouble(Read().Get(0) * 1000) / 1000;
			return Shown == 0 ? 0.0 : Shown;
		})
		.MinValue_Lambda([Min] { return TOptional<double>(Min()); })
		.MaxValue_Lambda([Max] { return TOptional<double>(Max()); })
		.EnableSlider(false)
		.MaxFractionalDigits(TOptional<int32>(3))
		// This also comes when a field is left without a change. Its text is then still what it showed after Enter, even if
		// that was undone since. Only the first time: typed again later, or for another part, the same number is meant.
		.OnValueCommitted_Lambda([Read, OnChange, Sent = TOptional<double>()](double Next, ETextCommit::Type How) mutable
		{
			const bool bEnter = How == ETextCommit::OnEnter, bSentAlready = Sent && FMath::Abs(Next - *Sent) <= Rounding;
			Sent.Reset();
			if (!bEnter && bSentAlready) return;
			const TOptional<double> Was = Read();
			if (Was && FMath::Abs(Next - *Was) > Rounding) OnChange(Next);
			// Not always what was typed: 270 degrees shows as -90.
			if (bEnter) Sent = Read();
		});
	return SNew(SBox)
		.Visibility_Lambda([Read] { return Read() ? EVisibility::Visible : EVisibility::Collapsed; })
		[Row(Label, Field)];
}

const TArray<FOption>& Directions()
{
	static const TArray<FOption> List = {
		{TEXT("+x"), TEXT("+X")}, {TEXT("-x"), TEXT("-X")}, {TEXT("+y"), TEXT("+Y")}, {TEXT("-y"), TEXT("-Y")}, {TEXT("+z"), TEXT("Up")}, {TEXT("-z"), TEXT("Down")}};
	return List;
}

FText TextOf(const TArray<FOption>& Options, const FString& Id)
{
	const FOption* Option = Options.FindByPredicate([&Id](const FOption& One) { return One.Id == Id; });
	return Say(Option ? Option->Text : Id);
}

FString CurrentRecipe(const FRecipeChoice& Choice)
{
	if (Choice.bMixed) return TEXT("Mixed");
	if (Choice.Recipe.IsEmpty()) return TEXT("None");
	const FRecipeOption* Option = Choice.Options.FindByPredicate([&Choice](const FRecipeOption& One) { return One.Path == Choice.Recipe; });
	return Option ? Option->Name : TEXT("Unknown");
}
}

void SDesignPanel::Construct(const FArguments& InArgs)
{
	Tools = InArgs._Tools;
	OnLeave = InArgs._OnLeave;

	const TWeakObjectPtr<UDesignTools> Weak = Tools;
	const TSharedRef<SVerticalBox> List = SNew(SVerticalBox);
	const auto Add = [&List](const TSharedRef<SWidget>& Child) { List->AddSlot().AutoHeight()[Child]; };

	Add(DesignPanel::Write(TAttribute<FText>::CreateLambda([Weak]
	{
		return DesignPanel::Say(Weak.IsValid() && Weak->NumSelected() > 0 ? TEXT("Change the selected parts") : TEXT("Change the whole design"));
	}), Ui::Text, Ui::Heading, true));
	Add(DesignPanel::Write(TAttribute<FText>::CreateLambda([this] { return Summary(); })));

	const auto Tool = [Weak](TFunction<void(UDesignTools&)> Do)
	{
		return [Weak, Do] { if (UDesignTools* Now = Weak.Get()) Do(*Now); };
	};
	// The parts follow the crosshair, so the mouse has to look around again.
	const auto PickUp = [this](bool bCopy)
	{
		return [this, bCopy]
		{
			UDesignTools* Now = Tools.Get();
			if (!Now) return;
			Now->Carry(bCopy);
			OnLeave.ExecuteIfBound();
		};
	};
	Add(SNew(SBox).Visibility_Lambda([Weak] { return Weak.IsValid() && Weak->NumSelected() > 0 ? EVisibility::Visible : EVisibility::Collapsed; })
	[
		SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight()
		[
			DesignPanel::Beside(
				DesignPanel::Button(*FPlayKeys::Say(EKeys::M, INVTEXT("Move ({0})")).ToString(), PickUp(false), TEXT("Pick the parts up and put them down elsewhere")),
				DesignPanel::Button(*FPlayKeys::Say(Shortcuts::Duplicate, INVTEXT("Copy ({0})")).ToString(), PickUp(true), TEXT("Pick up a copy and put it down elsewhere")))
		]
		+ SVerticalBox::Slot().AutoHeight()
		[
			DesignPanel::Beside(
				DesignPanel::Button(TEXT("Delete (Del)"), Tool([](UDesignTools& Now) { Now.DeleteSelected(); })),
				DesignPanel::Button(TEXT("Select nothing"), Tool([](UDesignTools& Now) { Now.ClearSelection(); })))
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(FMargin(0, 4, 0, 0))
		[
			DesignPanel::Button(TEXT("Bring into view (Home)"), Tool([](UDesignTools& Now) { Now.BringIntoView(); }))
		]
	]);

	List->AddSlot().AutoHeight().Padding(FMargin(0, 8, 0, 0))[SAssignNew(NoteList, SVerticalBox)];
	Add(ExactTools());
	Add(SAssignNew(ChoiceList, SVerticalBox));
	Add(MirrorTools());
	Add(RepeatTools());
	Add(MoveTools());
	// The last one, so that its results have room below it.
	Add(LinkTools());

	ChildSlot
	[
		SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Panel).Padding(FMargin(14))
		[
			SNew(SBox).WidthOverride(DesignPanel::Width)
			[
				SAssignNew(Scroll, SScrollBox).Tag(TEXT("Panel.All")).ScrollBarStyle(&Ui::ScrollBar())
				+ SScrollBox::Slot().Padding(FMargin(0, 0, 6, 0))[List]
			]
		]
	];

	if (UDesignTools* Now = Tools.Get()) Changed = Now->OnChanged.AddSP(this, &SDesignPanel::Refresh);
	Refresh();
}

SDesignPanel::~SDesignPanel()
{
	if (UDesignTools* Now = Tools.Get()) Now->OnChanged.Remove(Changed);
}

FReply SDesignPanel::OnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event)
{
	// Otherwise Slate would use Tab to go to the next field.
	if (Event.GetKey() != EKeys::Tab || !OnLeave.IsBound()) return SCompoundWidget::OnPreviewKeyDown(Geometry, Event);
	OnLeave.Execute();
	return FReply::Handled();
}

void SDesignPanel::OnMouseEnter(const FGeometry& Geometry, const FPointerEvent& Event)
{
	SCompoundWidget::OnMouseEnter(Geometry, Event);
	bPointerInside = true;
	SuggestSpacing();
}

void SDesignPanel::OnMouseLeave(const FPointerEvent& Event)
{
	SCompoundWidget::OnMouseLeave(Event);
	bPointerInside = false;
}

FReply SDesignPanel::OnMouseButtonDown(const FGeometry&, const FPointerEvent&)
{
	// Finishes what was being typed.
	FSlateApplication::Get().SetAllUserFocusToGameViewport();
	return FReply::Handled();
}

FReply SDesignPanel::OnMouseButtonUp(const FGeometry&, const FPointerEvent&) { return FReply::Handled(); }
FReply SDesignPanel::OnMouseButtonDoubleClick(const FGeometry&, const FPointerEvent&) { return FReply::Handled(); }
FReply SDesignPanel::OnMouseWheel(const FGeometry&, const FPointerEvent&) { return FReply::Handled(); }

FText SDesignPanel::Summary() const
{
	const UDesignTools* Now = Tools.Get();
	if (!Now) return FText::GetEmpty();
	const TArray<FKindCount>& Kinds = Now->Kinds();
	TArray<FString> Words;
	int32 More = 0;
	for (int32 I = 0; I < Kinds.Num(); ++I)
	{
		if (I < DesignPanel::KindsShown) Words.Add(FString::Printf(TEXT("%d %s"), Kinds[I].Count, *Kinds[I].Name));
		else More += Kinds[I].Count;
	}
	FString Text = FString::Join(Words, TEXT(", "));
	if (More > 0) Text += FString::Printf(TEXT(" and %d more"), More);
	return DesignPanel::Say(Text);
}

void SDesignPanel::Refresh()
{
	FillNotes();
	FillChoices();
	FillLink();
	SuggestSpacing();
}

void SDesignPanel::FillNotes()
{
	NoteList->ClearChildren();
	const UDesignTools* Now = Tools.Get();
	if (!Now) return;
	const TWeakObjectPtr<UDesignTools> Weak = Tools;
	if (!Now->Report().IsEmpty()) NoteList->AddSlot().AutoHeight()[DesignPanel::Write(DesignPanel::Say(Now->Report()), DesignPanel::Good)];
	for (const FDesignNote& Note : Now->Notes())
	{
		const FString Text = Note.Parts.Num() > 1 ? FString::Printf(TEXT("%d parts: %s"), Note.Parts.Num(), *Note.Message) : Note.Message;
		const TArray<FString> Parts = Note.Parts;
		NoteList->AddSlot().AutoHeight().Padding(FMargin(0, 4, 0, 0))
		[
			SNew(SButton)
			.ButtonStyle(&Ui::Button())
			.ContentPadding(0)
			.HAlign(HAlign_Fill)
			.IsFocusable(false)
			.IsEnabled(Parts.Num() > 0)
			.ToolTip(Ui::Tip(INVTEXT("Select these parts")))
			.OnClicked_Lambda([Weak, Parts]
			{
				if (UDesignTools* Host = Weak.Get()) Host->Select(Parts);
				return FReply::Handled();
			})
			[DesignPanel::Write(DesignPanel::Say(Text), Note.bBlocked ? Ui::Blocked : Ui::Warning)]
		];
	}
	if (Now->CanMirrorTheRest())
		NoteList->AddSlot().AutoHeight().Padding(FMargin(0, 4, 0, 0))
		[
			DesignPanel::Button(TEXT("Mirror without them"), [Weak] { if (UDesignTools* Host = Weak.Get()) Host->MirrorTheRest(); })
		];
}

void SDesignPanel::FillChoices()
{
	const UDesignTools* Now = Tools.Get();
	FString Wanted;
	if (Now)
	{
		for (const FTierChoice& Tier : Now->Tiers()) Wanted += FString::Printf(TEXT("%s %d;"), *Tier.Family, Tier.Mark);
		for (const FRecipeChoice& Recipe : Now->Recipes()) Wanted += FString::Printf(TEXT("%s %s %d;"), *Recipe.Machine, *Recipe.Recipe, Recipe.bMixed ? 1 : 0);
	}
	if (Wanted == ShownChoices) return;
	ShownChoices = Wanted;
	ChoiceList->ClearChildren();
	if (!Now) return;
	const TWeakObjectPtr<UDesignTools> Weak = Tools;

	if (Now->Tiers().Num() > 0) ChoiceList->AddSlot().AutoHeight()[DesignPanel::Heading(TEXT("Tiers"))];
	for (const FTierChoice& Tier : Now->Tiers())
	{
		TArray<DesignPanel::FOption> Options;
		for (const int32 Mark : Tier.Marks) Options.Add({FString::FromInt(Mark), FString::Printf(TEXT("Mk.%d"), Mark)});
		const FString Current = Tier.Mark > 0 ? FString::Printf(TEXT("Mk.%d"), Tier.Mark) : FString(TEXT("Mixed"));
		const FString Family = Tier.Family;
		ChoiceList->AddSlot().AutoHeight()[DesignPanel::Row(Tier.Name, DesignPanel::Dropdown(DesignPanel::Say(Current), Options, [Weak, Family](const FString& Mark)
		{
			if (UDesignTools* Host = Weak.Get()) Host->ChangeTier(Family, FCString::Atoi(*Mark));
		}))];
	}

	if (Now->Recipes().Num() > 0) ChoiceList->AddSlot().AutoHeight()[DesignPanel::Heading(TEXT("Recipes"))];
	for (const FRecipeChoice& Recipe : Now->Recipes())
	{
		TArray<DesignPanel::FOption> Options;
		for (const FRecipeOption& Option : Recipe.Options) Options.Add({Option.Path, Option.Name});
		const FString Machine = Recipe.Machine;
		ChoiceList->AddSlot().AutoHeight()[DesignPanel::Row(Recipe.Name, DesignPanel::Dropdown(DesignPanel::Say(DesignPanel::CurrentRecipe(Recipe)), Options, [Weak, Machine](const FString& Path)
		{
			if (UDesignTools* Host = Weak.Get()) Host->ChangeRecipe(Machine, Path);
		}))];
	}
}

/** Finding a spacing takes the helper a while, so it is asked for only while the pointer is on the panel. */
void SDesignPanel::SuggestSpacing()
{
	UDesignTools* Now = Tools.Get();
	if (!Now) return;
	const double Suggested = Now->SuggestedSpacing();
	if (Suggested > 0)
	{
		bSpacingAsked = false;
		if (Suggested == TakenSpacing || SpacingField->HasKeyboardFocus() || SpacingField->HasFocusedDescendants()) return;
		TakenSpacing = Suggested;
		// The answer may come after the person has typed a spacing.
		if (bSpacingTyped) return;
		SpacingMeters = Suggested / 100;
		SpacingField->SetValue(SpacingMeters);
	}
	else if (!bSpacingAsked && bPointerInside)
	{
		bSpacingAsked = true;
		bSpacingTyped = false;
		Now->AskSpacing(Direction[1]);
	}
}

void SDesignPanel::SetDirection(const FString& Next)
{
	const bool bNewAxis = Next[1] != Direction[1];
	Direction = Next;
	UDesignTools* Now = Tools.Get();
	if (!Now || !bNewAxis) return;
	TakenSpacing = 0;
	bSpacingAsked = true;
	bSpacingTyped = false;
	Now->AskSpacing(Direction[1]);
}

TSharedRef<SWidget> SDesignPanel::ExactTools()
{
	const TWeakObjectPtr<UDesignTools> Weak = Tools;
	using FRead = TFunction<double(const FExactPlace&)>;
	const auto Read = [Weak](FRead What) -> TFunction<TOptional<double>()>
	{
		return [Weak, What]
		{
			const UDesignTools* Now = Weak.Get();
			return Now && Now->Exact() ? TOptional<double>(What(*Now->Exact())) : TOptional<double>();
		};
	};
	const auto Is = [](double Value) -> TFunction<double()> { return [Value] { return Value; }; };
	const auto Place = [&](const TCHAR* Label, int32 Axis)
	{
		return DesignPanel::ExactRow(Label, Read([Axis](const FExactPlace& Now) { return Now.At[Axis] / 100; }),
			[Weak, Axis](double Metres) { if (UDesignTools* Now = Weak.Get()) Now->PlaceAt(Axis, Metres * 100); },
			Is(-DesignPanel::Farthest), Is(DesignPanel::Farthest));
	};
	const TFunction<TOptional<double>()> Length = [Weak]
	{
		const UDesignTools* Now = Weak.Get();
		return Now && Now->Exact() && Now->Exact()->Length ? TOptional<double>(*Now->Exact()->Length / 100) : TOptional<double>();
	};
	const TFunction<TOptional<double>()> Shortest = Read([](const FExactPlace& Now) { return Now.MinLength / 100; });
	const TFunction<TOptional<double>()> Longest = Read([](const FExactPlace& Now) { return Now.MaxLength / 100; });
	// The names differ from those under "Move by", because the check finds a field by its name.
	return SNew(SVerticalBox)
		.Visibility_Lambda([Weak] { return Weak.IsValid() && Weak->Exact() ? EVisibility::Visible : EVisibility::Collapsed; })
		+ SVerticalBox::Slot().AutoHeight()[DesignPanel::Heading(TEXT("Exact place"))]
		+ SVerticalBox::Slot().AutoHeight()[Place(TEXT("Position X (m)"), 0)]
		+ SVerticalBox::Slot().AutoHeight()[Place(TEXT("Position Y (m)"), 1)]
		+ SVerticalBox::Slot().AutoHeight()[Place(TEXT("Height (m)"), 2)]
		+ SVerticalBox::Slot().AutoHeight()
		[
			DesignPanel::ExactRow(TEXT("Heading (degrees)"), Read([](const FExactPlace& Now) { return Now.Heading; }),
				[Weak](double Degrees) { if (UDesignTools* Now = Weak.Get()) Now->TurnTo(Degrees); }, Is(-360), Is(360))
		]
		+ SVerticalBox::Slot().AutoHeight()
		[
			DesignPanel::ExactRow(TEXT("Length (m)"), Length,
				[Weak](double Metres) { if (UDesignTools* Now = Weak.Get()) Now->MakeLong(Metres * 100); },
				[Shortest] { return Shortest().Get(0); }, [Longest] { return Longest().Get(DesignPanel::Farthest); })
		];
}

TSharedRef<SWidget> SDesignPanel::MirrorTools()
{
	static const TArray<DesignPanel::FOption> Axes = {{TEXT("x"), TEXT("Along X")}, {TEXT("y"), TEXT("Along Y")}};
	const auto Run = [this](bool bCopy)
	{
		return [this, bCopy] { if (UDesignTools* Now = Tools.Get()) Now->Mirror(MirrorAxis[0], bCopy); };
	};
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight()[DesignPanel::Heading(TEXT("Mirror"))]
		+ SVerticalBox::Slot().AutoHeight()
		[
			DesignPanel::Row(TEXT("Direction"), DesignPanel::Dropdown(
				TAttribute<FText>::CreateLambda([this] { return DesignPanel::TextOf(Axes, MirrorAxis); }), Axes,
				[this](const FString& Axis) { MirrorAxis = Axis; }))
		]
		+ SVerticalBox::Slot().AutoHeight()
		[
			DesignPanel::Beside(
				DesignPanel::Button(TEXT("Mirror"), Run(false)),
				DesignPanel::Button(TEXT("Add mirrored copy"), Run(true), TEXT("Puts it right beside the original")))
		];
}

TSharedRef<SWidget> SDesignPanel::RepeatTools()
{
	SpacingField = DesignPanel::Number<double>(SpacingMeters, 0, DesignPanel::Farthest, [this](double Next)
	{
		// This also comes when the field is left without a change.
		if (FMath::Abs(Next - SpacingMeters) <= DesignPanel::Rounding) return;
		SpacingMeters = Next;
		bSpacingTyped = true;
	});
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight()[DesignPanel::Heading(TEXT("Repeat"))]
		+ SVerticalBox::Slot().AutoHeight()
		[
			DesignPanel::Row(TEXT("Direction"), DesignPanel::Dropdown(
				TAttribute<FText>::CreateLambda([this] { return DesignPanel::TextOf(DesignPanel::Directions(), Direction); }), DesignPanel::Directions(),
				[this](const FString& Next) { SetDirection(Next); }))
		]
		+ SVerticalBox::Slot().AutoHeight()[DesignPanel::Row(TEXT("Spacing (m)"), SpacingField.ToSharedRef())]
		+ SVerticalBox::Slot().AutoHeight()
		[
			DesignPanel::Row(TEXT("Copies"), DesignPanel::Number<int32>(Copies, 1, 50, [this](int32 Next) { Copies = Next; }))
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(FMargin(0, 4, 0, 0))
		[
			DesignPanel::Button(TEXT("Repeat"), [this]
			{
				UDesignTools* Now = Tools.Get();
				if (!Now || SpacingMeters <= 0) return;
				FVector Step = FVector::ZeroVector;
				Step[Direction[1] - TEXT('x')] = SpacingMeters * (Direction[0] == TEXT('-') ? -100 : 100);
				Now->Repeat(Step, Copies);
			})
		];
}

TSharedRef<SWidget> SDesignPanel::MoveTools()
{
	const auto Distance = [this](int32 Axis)
	{
		return DesignPanel::Number<double>(0, -DesignPanel::Farthest, DesignPanel::Farthest, [this, Axis](double Next) { MoveMeters[Axis] = Next; });
	};
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight()[DesignPanel::Heading(TEXT("Move by"))]
		+ SVerticalBox::Slot().AutoHeight()[DesignPanel::Row(TEXT("X (m)"), Distance(0))]
		+ SVerticalBox::Slot().AutoHeight()[DesignPanel::Row(TEXT("Y (m)"), Distance(1))]
		+ SVerticalBox::Slot().AutoHeight()[DesignPanel::Row(TEXT("Up (m)"), Distance(2))]
		+ SVerticalBox::Slot().AutoHeight()
		[
			DesignPanel::Row(TEXT("Turn (degrees)"), DesignPanel::Number<double>(0, -360, 360, [this](double Next) { MoveDegrees = Next; }))
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(FMargin(0, 4, 0, 0))
		[
			DesignPanel::Button(TEXT("Move"), [this]
			{
				UDesignTools* Now = Tools.Get();
				if (Now && (!MoveMeters.IsZero() || MoveDegrees != 0)) Now->MoveBy(MoveMeters * 100, MoveDegrees);
			})
		];
}

TSharedRef<SWidget> SDesignPanel::LinkTools()
{
	static const TArray<DesignPanel::FOption> Turns = {{TEXT("0"), TEXT("0 degrees")}, {TEXT("1"), TEXT("90 degrees")}, {TEXT("2"), TEXT("180 degrees")}, {TEXT("3"), TEXT("270 degrees")}};
	const auto IsOpenArea = [this] { return Tools.IsValid() && Tools->IsOpenArea(); };
	const TAttribute<EVisibility> Choosing = TAttribute<EVisibility>::CreateLambda([IsOpenArea] { return IsOpenArea() ? EVisibility::Collapsed : EVisibility::Visible; });
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight()[SAssignNew(LinkTitle, SBox)[DesignPanel::Heading(TEXT("Link check"))]]
		+ SVerticalBox::Slot().AutoHeight()
		[
			DesignPanel::Write(TAttribute<FText>::CreateLambda([IsOpenArea]
			{
				return IsOpenArea() ? INVTEXT("Shows what is connected between the blueprints here, and which ends could meet but don't.")
					: INVTEXT("Shows what would connect if a second blueprint went against this one with Blueprint Snap & Auto Connect. It changes nothing.");
			}))
		]
		+ SVerticalBox::Slot().AutoHeight()[SAssignNew(SecondField, SBox).Visibility(Choosing)]
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(SBox).Visibility(Choosing)[DesignPanel::Row(TEXT("At its side"), SNew(SBox).Tag(TEXT("Panel.LinkSide"))
			[
				DesignPanel::Dropdown(TAttribute<FText>::CreateLambda([this] { return DesignPanel::TextOf(DesignPanel::Directions(), LinkSide); }), DesignPanel::Directions(),
					[this](const FString& Next) { LinkSide = Next; })
			])]
		]
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(SBox).Visibility(Choosing)[DesignPanel::Row(TEXT("Turned by"), DesignPanel::Dropdown(
				TAttribute<FText>::CreateLambda([this] { return DesignPanel::TextOf(Turns, LinkTurn); }), Turns,
				[this](const FString& Next) { LinkTurn = Next; }))]
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(FMargin(0, 4, 0, 0))
		[
			SNew(SBox).Tag(TEXT("Panel.LinkCheck"))
			[
				DesignPanel::Button(TEXT("Check the link"), [this] { if (UDesignTools* Now = Tools.Get()) Now->CheckLink(Second, LinkSide, FCString::Atoi(*LinkTurn)); })
			]
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(FMargin(0, 8, 0, 0))[SAssignNew(LinkList, SVerticalBox).Tag(TEXT("Panel.Link"))];
}

void SDesignPanel::FillLink()
{
	const UDesignTools* Now = Tools.Get();
	if (!Now) return;
	const TWeakObjectPtr<UDesignTools> Weak = Tools;
	FString Saves = TEXT("\n");
	for (const TPair<FString, FString>& Saved : Now->SavedBlueprints()) Saves += Saved.Key + TEXT("\n") + Saved.Value + TEXT("\n");
	if (ShownSaved != Saves)
	{
		ShownSaved = Saves;
		TArray<DesignPanel::FOption> Options = {{FString(), TEXT("This one again")}};
		for (const TPair<FString, FString>& Saved : Now->SavedBlueprints()) Options.Add({Saved.Key, Saved.Value});
		if (!Options.ContainsByPredicate([this](const DesignPanel::FOption& One) { return One.Id == Second; })) Second.Empty();
		SecondField->SetContent(DesignPanel::Row(TEXT("Second one"), SNew(SBox).Tag(TEXT("Panel.LinkWith"))
		[
			DesignPanel::Dropdown(TAttribute<FText>::CreateLambda([this, Options] { return DesignPanel::TextOf(Options, Second); }), Options, [this](const FString& Next) { Second = Next; })
		]));
	}

	FString Wanted = Now->LinkReport();
	for (const FLinkLine& Line : Now->LinkLines()) Wanted += Line.Is + Line.Text + FString::Join(Line.Parts, TEXT(","));
	if (Wanted == ShownLink) return;
	ShownLink = Wanted;
	LinkList->ClearChildren();
	if (Now->LinkReport().IsEmpty()) return;
	LinkList->AddSlot().AutoHeight()[DesignPanel::Write(DesignPanel::Say(Now->LinkReport()), Ui::Text)];
	for (const FLinkLine& Line : Now->LinkLines())
	{
		const TArray<FString> Parts = Line.Parts;
		const FLinearColor Color = Line.Is == TEXT("joined") ? DesignPanel::Good : Line.Is == TEXT("blocked") ? Ui::Blocked : Ui::Warning;
		LinkList->AddSlot().AutoHeight().Padding(FMargin(0, 4, 0, 0))
		[
			SNew(SButton)
			.ButtonStyle(&Ui::Button())
			.ContentPadding(0)
			.HAlign(HAlign_Fill)
			.IsFocusable(false)
			.IsEnabled(Parts.Num() > 0)
			.OnClicked_Lambda([Weak, Parts]
			{
				if (UDesignTools* Host = Weak.Get()) Host->Select(Parts);
				return FReply::Handled();
			})
			[DesignPanel::Write(DesignPanel::Say(Line.Text), Color)]
		];
	}
	LinkList->AddSlot().AutoHeight().Padding(FMargin(0, 6, 0, 0))
	[
		DesignPanel::Write(INVTEXT("Click a line to select its parts. Only how far it reaches has been tried in the running game. Try your blueprint there once before you count on it."), Ui::Muted, Ui::Small)
	];
	// The text takes a few frames to wrap, and only then the list has its height.
	RegisterActiveTimer(0.1f, FWidgetActiveTimerDelegate::CreateLambda([this](double, float)
	{
		Scroll->ScrollDescendantIntoView(LinkTitle, false, EDescendantScrollDestination::TopOrLeft);
		return EActiveTimerReturnType::Stop;
	}));
}

TSharedPtr<SWidget> AddDesignPanel(UWorld& World, UDesignTools& Tools, FSimpleDelegate OnLeave)
{
	UGameViewportClient* Viewport = World.GetGameViewport();
	if (!Viewport) return nullptr;
	const TSharedRef<SWidget> Panel = SNew(SOverlay)
		.Visibility(EVisibility::SelfHitTestInvisible)
		+ SOverlay::Slot()
		[
			SNew(SDesignOutline).Tools(TWeakObjectPtr<UDesignTools>(&Tools))
		]
		+ SOverlay::Slot().HAlign(HAlign_Right).VAlign(VAlign_Top).Padding(FMargin(0, 24, 24, 64))
		[
			SNew(SDesignPanel).Tools(TWeakObjectPtr<UDesignTools>(&Tools)).OnLeave(OnLeave)
		];
	Viewport->AddViewportWidgetContent(Panel, 10);
	return Panel;
}

void RemoveDesignPanel(UWorld& World, TSharedPtr<SWidget>& Panel)
{
	UGameViewportClient* Viewport = World.GetGameViewport();
	if (Viewport && Panel) Viewport->RemoveViewportWidgetContent(Panel.ToSharedRef());
	Panel.Reset();
}
