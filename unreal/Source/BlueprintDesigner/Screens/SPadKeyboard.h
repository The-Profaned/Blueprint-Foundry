#pragma once

#include "CoreMinimal.h"
#include "InputCoreTypes.h"
#include "Widgets/SCompoundWidget.h"

class FDesignerScreens;
class FSlateApplication;

/**
 * Types with a controller, once it has clicked a text field. The game asks Steam for a keyboard, which only a program that
 * was started from Steam can do, so this one is our own.
 */
class FPadKeyboard
{
public:
	/** The rows of letters, and one with the wide keys under them. */
	static constexpr int32 Columns = 10, LetterRows = 4;
	/** Each as wide as two letters. */
	enum class EWide { Capitals, Signs, Space, Delete, Done, Num };

	/** A click, which may have been on a field. */
	void Clicked(double Now) { Until = Now + 0.3; }
	/** `Field` is the text field that has the keyboard, if there is one and a controller is used. `Window` is where the program is. */
	void Tick(const FSlateApplication& Slate, const TSharedPtr<SWidget>& Field, const FSlateRect& Window);
	bool IsOpen() const { return bOpen; }
	/** Over the field instead of under it, so that one sees what is typed. */
	bool IsAbove() const { return bAbove; }
	/** What a button does. `Tap` presses a key of a real keyboard. */
	void Press(FSlateApplication& Slate, const FKey& Button, bool bRepeat, TFunctionRef<void(const FKey&)> Tap);

	FString NameAt(int32 Row, int32 Column) const;
	bool IsAt(int32 InRow, int32 InColumn) const { return Row == InRow && (Row < LetterRows ? Column == InColumn : Column / 2 == InColumn); }

private:
	void Do(FSlateApplication& Slate, EWide Key, TFunctionRef<void(const FKey&)> Tap);

	/** Where the letters start. */
	int32 Row = 1, Column = 0;
	bool bOpen = false, bAbove = false, bCapitals = false, bSigns = false, bManyLines = false;
	/** A field that gets the keyboard before this was clicked. */
	double Until = 0;
};

class SPadKeyboard : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SPadKeyboard) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);

private:
	const FPadKeyboard& Its() const;

	/** Owns this widget, so it outlives it. */
	FDesignerScreens* Screens = nullptr;
};
