#include "SQuickSearch.h"

#include <cmath>

#include "Algo/AnyOf.h"
#include "DesignerScreens.h"
#include "Framework/Application/SlateApplication.h"
#include "Math/BasicMathExpressionEvaluator.h"
#include "Misc/ExpressionParser.h"
#include "Misc/Paths.h"
#include "PlayKeys.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
constexpr int32 MostResults = 8;
constexpr float FromTop = 120, PanelWidth = 640;

/** Unreal's own sums, in which powers, roots and remainders are only right to seven digits. */
struct FSums
{
	FTokenDefinitions Tokens;
	FExpressionGrammar Grammar;
	FOperatorJumpTable Does;

	FSums()
	{
		using namespace ExpressionParser;
		Tokens.IgnoreWhitespace();
		Tokens.DefineToken(&ConsumeSymbol<FSubExpressionStart>);
		Tokens.DefineToken(&ConsumeSymbol<FSubExpressionEnd>);
		FBasicMathExpressionEvaluator::DefineArithmeticTokens(Tokens);
		Tokens.DefineToken(&ConsumeNumber);
		Grammar.DefineGrouping<FSubExpressionStart, FSubExpressionEnd>();
		FBasicMathExpressionEvaluator::DefineArithmeticOperators(Grammar);
		FBasicMathExpressionEvaluator::MapArithmeticOperators(Does);
		Does.MapPreUnary<FSquareRoot>([](double N) { return std::sqrt(N); });
		Does.MapBinary<FPower>([](double A, double B) { return std::pow(A, B); });
		Does.MapBinary<FPercent>([](double A, double B) { return std::fmod(A, B); });
	}
};

/** What a sum such as 3 * (2 + 1) comes to, or nothing for any other text and for a number alone. */
FString ResultOf(const FString& Text)
{
	static const FSums Sums;
	if (Text.IsNumeric()) return FString();
	const FExpressionResult Result = ExpressionParser::Evaluate(*Text.ToLower(), Sums.Tokens, Sums.Grammar, Sums.Does);
	const double* Number = Result.IsValid() ? Result.GetValue().Cast<double>() : nullptr;
	return Number && FMath::IsFinite(*Number) ? FString::Printf(TEXT("%.12g"), *Number) : FString();
}
}

void SQuickSearch::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	Screens->OnCatalog.AddSP(this, &SQuickSearch::Fill);
	const auto When = [](TFunction<bool()> Is) { return TAttribute<EVisibility>::CreateLambda([Is = MoveTemp(Is)] { return Is() ? EVisibility::Visible : EVisibility::Collapsed; }); };
	const TSharedRef<STextBlock> About = Ui::Label(TAttribute<FText>::CreateLambda([this] { return Note; }), Ui::Body, Ui::Muted);
	About->SetWrapTextAt(PanelWidth - 32);
	ChildSlot.HAlign(HAlign_Center).VAlign(VAlign_Top).Padding(24, FromTop, 24, 0)
	[
		SNew(SBox).WidthOverride(PanelWidth)
		[
			SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Panel).Padding(16)
			[
				SNew(SVerticalBox)
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 12)
				[
					SNew(SHorizontalBox)
					+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center) [ Ui::Label(FPlayKeys::Shown(EKeys::N, INVTEXT("Quick search ({0})")), Ui::Heading, Ui::Text, true) ]
					+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ Ui::Label(INVTEXT("Right click or Esc closes the search"), Ui::Small, Ui::Muted) ]
				]
				+ SVerticalBox::Slot().AutoHeight()
				[
					SAssignNew(Field, SEditableTextBox).Tag("Search.Field").Style(&Ui::Field()).HintText(INVTEXT("Part or sum"))
					.OnTextChanged_Lambda([this](const FText& Words)
					{
						Typed = Words.ToString().TrimStartAndEnd();
						Fill();
					})
					.OnKeyCharHandler_Lambda([this](const FGeometry&, const FCharacterEvent& Event)
					{
						// Ctrl with a letter comes as a character too.
						const bool bControl = Event.GetCharacter() < TEXT(' ') && Event.GetCharacter() != TEXT('\b');
						return bEatCharacters || bControl ? FReply::Handled() : FReply::Unhandled();
					})
				]
				+ SVerticalBox::Slot().AutoHeight()
				[
					SNew(SBox).Padding(0, 12, 0, 0).Visibility(When([this] { return !Sum.IsEmpty(); }))
					[
						SNew(STextBlock).Tag("Search.Sum").Font(Ui::Font(Ui::Title, true)).ColorAndOpacity(Ui::Accent).Text_Lambda([this] { return FText::FromString(TEXT("= ") + Sum); })
					]
				]
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 12, 0, 0) [ SAssignNew(Rows, SVerticalBox) ]
				+ SVerticalBox::Slot().AutoHeight() [ SNew(SBox).Tag("Search.Note").Visibility(When([this] { return !Note.IsEmpty(); })) [ About ] ]
				+ SVerticalBox::Slot().AutoHeight()
				[
					SNew(SBox).Padding(0, 8, 0, 0).Visibility(When([this] { return !Found.IsEmpty(); }))
					[
						Ui::Label(TAttribute<FText>::CreateLambda([]
						{
							return FPlayKeys::Modifier(EKeys::LeftAlt, FPlayKeys::AreSlotsUsual() ? INVTEXT("Up and Down choose. Enter takes the part. {0} and a number key put it in the hotbar.") : INVTEXT("Up and Down choose. Enter takes the part. {0} and the key of a slot put it in the hotbar."));
						}), Ui::Small, Ui::Muted)
					]
				]
			]
		]
	];
	Fill();
}

void SQuickSearch::Open()
{
	Field->SetText(FText::GetEmpty());
	Typed.Empty();
	// The N that opens the search may still be down.
	bEatCharacters = true;
	Fill();
}

void SQuickSearch::Escape()
{
	Screens->Show(EScreen::None);
}

FReply SQuickSearch::OnFocusReceived(const FGeometry& Geometry, const FFocusEvent& Event)
{
	return FReply::Handled().SetUserFocus(Field.ToSharedRef(), Event.GetCause());
}

FReply SQuickSearch::OnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event)
{
	const FKey Key = Event.GetKey();
	if (Event.IsRepeat() && bEatCharacters) return FReply::Handled();
	if (Key == EKeys::Up || Key == EKeys::Down)
	{
		if (!Found.IsEmpty()) Chosen = (Chosen + (Key == EKeys::Down ? 1 : Found.Num() - 1)) % Found.Num();
		return FReply::Handled();
	}
	if (Event.IsRepeat()) return FReply::Unhandled();

	bEatCharacters = true;
	if (Key == EKeys::Enter)
	{
		Take(Chosen);
		return FReply::Handled();
	}
	// AltGr types characters, and comes as Ctrl with Alt.
	if (const int32 Slot = FDesignerScreens::SlotOf(Key); Slot != INDEX_NONE && Event.IsAltDown() && !Event.IsControlDown())
	{
		if (Found.IsValidIndex(Chosen)) Screens->Hands().Assign(Slot, Found[Chosen]);
		return FReply::Handled();
	}
	bEatCharacters = false;
	return SBlueprintScreen::OnPreviewKeyDown(Geometry, Event);
}

FReply SQuickSearch::OnKeyDown(const FGeometry& Geometry, const FKeyEvent& Event)
{
	// Tab and the arrow keys would take the keyboard to another widget.
	return FSlateApplication::Get().GetNavigationDirectionFromKey(Event) == EUINavigation::Invalid ? FReply::Unhandled() : FReply::Handled();
}

FReply SQuickSearch::OnKeyUp(const FGeometry& Geometry, const FKeyEvent& Event)
{
	bEatCharacters = false;
	return FReply::Unhandled();
}

FReply SQuickSearch::OnPreviewMouseButtonDown(const FGeometry& Geometry, const FPointerEvent& Event)
{
	if (Event.GetEffectingButton() != EKeys::RightMouseButton) return FReply::Unhandled();
	Escape();
	return FReply::Handled();
}

void SQuickSearch::Take(int32 At)
{
	if (!Found.IsValidIndex(At)) return;
	Screens->Hands().Choose(Found[At]);
	Screens->Show(EScreen::None);
}

void SQuickSearch::Fill()
{
	Chosen = 0;
	Sum = ResultOf(Typed);
	Found = Screens->Search(Typed);
	const int32 More = Found.Num() - MostResults;
	if (More > 0) Found.SetNum(MostResults);
	// An unfinished sum isn't the name of a part.
	const bool bWords = Algo::AnyOf(Typed.Replace(TEXT("sqrt"), TEXT("")), [](TCHAR Each) { return FChar::IsAlpha(Each); });
	Note = Typed.IsEmpty() ? INVTEXT("Type words from the name of a part, or a sum such as 4 * 37.5 / 2.")
		: Screens->Catalog.Parts.IsEmpty() ? INVTEXT("The parts are still loading.")
		: More > 0 ? FText::Format(INVTEXT("There are {0} more. Type more to find them."), More)
		: Found.IsEmpty() && bWords ? FText::Format(INVTEXT("No part has \"{0}\" in its name."), FText::FromString(Typed)) : FText::GetEmpty();
	Rows->ClearChildren();
	for (int32 I = 0; I < Found.Num(); ++I) Rows->AddSlot().AutoHeight().Padding(0, 0, 0, 4) [ Row(I) ];
}

TSharedRef<SWidget> SQuickSearch::Row(int32 At)
{
	const FString Type = Found[At].Id;
	FString Its;
	for (const FScreenCategory& Shelf : Screens->Catalog.Categories)
		for (const FScreenGroup& Group : Shelf.Groups)
			if (Group.Parts.Contains(Type)) Its = Group.Name;
	const auto InHotbar = [this, Type]
	{
		const int32 Slot = Screens->State().Slots.IndexOfByPredicate([&Type](const FHandItem& Item) { return Item.Id == Type; });
		return Slot == INDEX_NONE ? FText::GetEmpty() : FPlayKeys::Say(FDesignerScreens::NumberKeys()[Slot], INVTEXT("Key {0}"));
	};
	return SNew(SOverlay)
		+ SOverlay::Slot()
		[
			SNew(SButton).Tag(FName(TEXT("Search.") + FPaths::GetExtension(Type))).ButtonStyle(&Ui::FlatButton()).ContentPadding(FMargin(8, 4)).IsFocusable(false)
			.OnClicked_Lambda([this, At] { Take(At); return FReply::Handled(); })
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().AutoWidth() [ Screens->Picture(Found[At], 40) ]
				+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(12, 0)
				[
					SNew(SVerticalBox)
					+ SVerticalBox::Slot().AutoHeight()
					[
						SNew(STextBlock).Text(FText::FromString(Screens->Catalog.Parts[Type].FullName)).Font(Ui::Font()).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
					]
					+ SVerticalBox::Slot().AutoHeight() [ Ui::Label(FText::FromString(Its), Ui::Small, Ui::Muted) ]
				]
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ Ui::Label(TAttribute<FText>::CreateLambda(InHotbar), Ui::Small, Ui::Muted, true) ]
			]
		]
		+ SOverlay::Slot()
		[
			SNew(SImage).Image(Ui::Edge()).Visibility_Lambda([this, At] { return Chosen == At ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
		];
}
