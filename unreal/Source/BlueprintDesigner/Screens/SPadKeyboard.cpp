#include "SPadKeyboard.h"

#include "DesignerScreens.h"
#include "Framework/Application/SlateApplication.h"
#include "PlayKeys.h"
#include "SBlueprintPieces.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SSpacer.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
constexpr float KeyWidth = 60, KeyHeight = 52, Gap = 6;
constexpr int32 WideKeys = int32(FPadKeyboard::EWide::Num);
constexpr TCHAR Backspace = 8;
/** A click on the edge of a field counts too. */
constexpr float FieldEdge = 14;
const TCHAR* const Letters[] = {TEXT("1234567890"), TEXT("qwertyuiop"), TEXT("asdfghjkl'"), TEXT("zxcvbnm,.-")};
const TCHAR* const Signs[] = {TEXT("1234567890"), TEXT("!?@#%&*+=_"), TEXT("()[]{}<>/\\"), TEXT(":;\"~^|$`\u00B0\u00B2")};

void Type(FSlateApplication& Slate, TCHAR Letter, bool bRepeat = false)
{
	Slate.ProcessKeyCharEvent(FCharacterEvent(Letter, FModifierKeysState(), Slate.GetUserIndexForKeyboard(), bRepeat));
}
}

void FPadKeyboard::Tick(const FSlateApplication& Slate, const TSharedPtr<SWidget>& Field, const FSlateRect& Window)
{
	if (!Field)
	{
		bOpen = false;
		return;
	}
	if (bOpen || Slate.GetCurrentTime() > Until) return;
	// Some screens give their search field the keyboard by themselves, and that shouldn't cover them.
	const FSlateRect Place = Field->GetTickSpaceGeometry().GetLayoutBoundingRect();
	if (!Place.ExtendBy(FMargin(FieldEdge)).ContainsPoint(Slate.GetCursorPos())) return;
	*this = FPadKeyboard();
	bOpen = true;
	bManyLines = Field->GetType() == "SMultiLineEditableText";
	bAbove = Place.GetCenter().Y > Window.GetCenter().Y;
}

FString FPadKeyboard::NameAt(int32 InRow, int32 InColumn) const
{
	if (InRow < LetterRows)
	{
		const FString Name = FString::Chr((bSigns ? Signs : Letters)[InRow][InColumn]);
		return bCapitals ? Name.ToUpper() : Name;
	}
	switch (EWide(InColumn))
	{
	case EWide::Capitals: return bCapitals ? TEXT("abc") : TEXT("ABC");
	case EWide::Signs: return bSigns ? TEXT("Letters") : TEXT("?!#");
	case EWide::Space: return TEXT("Space");
	case EWide::Delete: return TEXT("Delete");
	default: return bManyLines ? TEXT("New line") : TEXT("Done");
	}
}

void FPadKeyboard::Do(FSlateApplication& Slate, EWide Key, TFunctionRef<void(const FKey&)> Tap)
{
	switch (Key)
	{
	case EWide::Capitals: bCapitals = !bCapitals; break;
	case EWide::Signs: bSigns = !bSigns; break;
	case EWide::Space: Type(Slate, TEXT(' ')); break;
	case EWide::Delete: Type(Slate, Backspace); break;
	default:
		bOpen = bManyLines;
		Tap(EKeys::Enter);
	}
}

void FPadKeyboard::Press(FSlateApplication& Slate, const FKey& Button, bool bRepeat, TFunctionRef<void(const FKey&)> Tap)
{
	const auto Is = [&Button](const FKey& Cross, const FKey& Stick) { return Button == Cross || Button == Stick; };
	const int32 Down = Is(EKeys::Gamepad_DPad_Down, EKeys::Gamepad_LeftStick_Down) - Is(EKeys::Gamepad_DPad_Up, EKeys::Gamepad_LeftStick_Up);
	const int32 Right = Is(EKeys::Gamepad_DPad_Right, EKeys::Gamepad_LeftStick_Right) - Is(EKeys::Gamepad_DPad_Left, EKeys::Gamepad_LeftStick_Left);
	if (Down || Right)
	{
		Row = (Row + Down + LetterRows + 1) % (LetterRows + 1);
		Column = (Column + Right * (Row < LetterRows ? 1 : 2) + Columns) % Columns;
	}
	else if (Button == EKeys::Gamepad_FaceButton_Left) Type(Slate, Backspace, bRepeat);
	else if (Button == EKeys::Gamepad_LeftShoulder) Tap(EKeys::Left);
	else if (Button == EKeys::Gamepad_RightShoulder) Tap(EKeys::Right);
	// These once for each press.
	else if (bRepeat) return;
	else if (Button == EKeys::Gamepad_FaceButton_Bottom)
	{
		if (Row < LetterRows) Type(Slate, NameAt(Row, Column)[0]);
		else Do(Slate, EWide(Column / 2), Tap);
	}
	else if (Button == EKeys::Gamepad_FaceButton_Top) Do(Slate, EWide::Space, Tap);
	else if (Button == EKeys::Gamepad_LeftTrigger) Do(Slate, EWide::Capitals, Tap);
	else if (Button == EKeys::Gamepad_RightTrigger) Do(Slate, EWide::Signs, Tap);
	else if (Button == EKeys::Gamepad_Special_Right) Do(Slate, EWide::Done, Tap);
	else if (Button == EKeys::Gamepad_FaceButton_Right) bOpen = false;
}

const FPadKeyboard& SPadKeyboard::Its() const
{
	return Screens->PlayKeys->Keyboard();
}

void SPadKeyboard::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	const TSharedRef<SVerticalBox> Rows = SNew(SVerticalBox);
	for (int32 Row = 0; Row <= FPadKeyboard::LetterRows; ++Row)
	{
		const bool bWide = Row == FPadKeyboard::LetterRows;
		const TSharedRef<SHorizontalBox> Keys = SNew(SHorizontalBox);
		for (int32 Column = 0; Column < (bWide ? WideKeys : FPadKeyboard::Columns); ++Column)
		{
			const auto IsHere = [this, Row, Column] { return Its().IsAt(Row, Column); };
			Keys->AddSlot().AutoWidth().Padding(Column ? Gap : 0, Row ? Gap : 0, 0, 0)
			[
				SNew(SBox).Tag(FName(*FString::Printf(TEXT("Keyboard.%d.%d"), Row, Column))).WidthOverride(bWide ? KeyWidth * 2 + Gap : KeyWidth).HeightOverride(KeyHeight)
				[
					SNew(SOverlay)
					+ SOverlay::Slot() [ SNew(SImage).Image(Ui::Box()).ColorAndOpacity_Lambda([IsHere] { return IsHere() ? Ui::Line : Ui::Raised; }) ]
					+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
					[ Ui::Label(TAttribute<FText>::CreateLambda([this, Row, Column] { return FText::FromString(Its().NameAt(Row, Column)); }), bWide ? Ui::Body : Ui::Heading, Ui::Text, true) ]
					+ SOverlay::Slot() [ SNew(SImage).Image_Lambda([IsHere] { return Ui::Edge(IsHere()); }) ]
				]
			];
		}
		Rows->AddSlot().AutoHeight() [ Keys ];
	}
	Rows->AddSlot().AutoHeight().HAlign(HAlign_Center).Padding(0, 10, 0, 0)
	[ Ui::Label(PadActions::Say(INVTEXT("{Select} types, {X} deletes, {Y} is a space, {LT} capitals, {RT} signs, {LB} and {RB} move, {Cancel} closes")), Ui::Small, Ui::Muted) ];
	const auto Room = [this](bool bAbove) { return TAttribute<float>::CreateLambda([this, bAbove] { return Its().IsAbove() == bAbove ? 1.0f : 0.0f; }); };
	ChildSlot.HAlign(HAlign_Center).Padding(0, 48)
	[
		SNew(SVerticalBox)
		+ SVerticalBox::Slot().FillHeight(Room(false)) [ SNew(SSpacer) ]
		+ SVerticalBox::Slot().AutoHeight() [ SNew(SBox).Tag("Keyboard") [ Pieces::Panel(Rows, true) ] ]
		+ SVerticalBox::Slot().FillHeight(Room(true)) [ SNew(SSpacer) ]
	];
}
