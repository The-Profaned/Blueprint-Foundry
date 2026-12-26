#include "DesignPanelCheck.h"

#include "Framework/Application/SlateApplication.h"
#include "Input/Events.h"
#include "InputCoreTypes.h"
#include "Layout/Children.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/SWidget.h"
#include "Widgets/SWindow.h"
#include "Widgets/Text/STextBlock.h"

namespace DesignPanelCheck
{
using FTest = TFunctionRef<bool(const TSharedRef<SWidget>&)>;

/** The last widget that can be seen and passes the test. */
static TSharedPtr<SWidget> FindLast(const TSharedRef<SWidget>& In, FTest Test)
{
	if (!In->GetVisibility().IsVisible()) return nullptr;
	FChildren* Children = In->GetChildren();
	for (int32 I = Children->Num() - 1; I >= 0; --I)
		if (const TSharedPtr<SWidget> Found = FindLast(Children->GetChildAt(I), Test)) return Found;
	if (Test(In)) return In;
	return nullptr;
}

static TSharedPtr<SWidget> FindLast(FTest Test)
{
	TArray<TSharedRef<SWindow>> Windows;
	FSlateApplication::Get().GetAllVisibleWindowsOrdered(Windows);
	for (int32 I = Windows.Num() - 1; I >= 0; --I)
		if (const TSharedPtr<SWidget> Found = FindLast(Windows[I], Test)) return Found;
	return nullptr;
}

static bool IsText(const TSharedRef<SWidget>& Widget, const FString& Text)
{
	return Widget->GetType() == FName(TEXT("STextBlock")) && StaticCastSharedRef<STextBlock>(Widget)->GetText().ToString() == Text;
}

static bool IsButton(const TSharedRef<SWidget>& Widget)
{
	return Widget->GetType() == FName(TEXT("SButton"));
}

/** Tells if a button opens a menu. What the menu offers is in a list of its own, wherever Slate keeps that. */
static bool OpensMenu(const TSharedRef<SWidget>& Button)
{
	for (TSharedPtr<SWidget> Around = Button->GetParentWidget(); Around; Around = Around->GetParentWidget())
	{
		if (Around->GetType() == FName(TEXT("SComboButton"))) return true;
		if (Around->GetType() == FName(TEXT("SScrollBox"))) return false;
	}
	return false;
}

static TSharedPtr<SWidget> FindButton(const FString& Text, bool bOpensMenu)
{
	return FindLast([&Text, bOpensMenu](const TSharedRef<SWidget>& Widget)
	{
		return IsButton(Widget) && OpensMenu(Widget) == bOpensMenu
			&& FindLast(Widget, [&Text](const TSharedRef<SWidget>& Inside) { return IsText(Inside, Text); }).IsValid();
	});
}

TSharedPtr<SWidget> FindButton(const FString& Text)
{
	return FindButton(Text, false);
}

TSharedPtr<SWidget> FindMenu(const FString& Text)
{
	return FindButton(Text, true);
}

TSharedPtr<SWidget> FindField(const FString& Label)
{
	const TSharedPtr<SWidget> Said = FindLast([&Label](const TSharedRef<SWidget>& Widget) { return IsText(Widget, Label); });
	for (TSharedPtr<SWidget> Around = Said; Around; Around = Around->GetParentWidget())
	{
		const TSharedPtr<SWidget> Found = FindLast(Around.ToSharedRef(), [](const TSharedRef<SWidget>& Widget)
		{
			return IsButton(Widget) || Widget->GetType().ToString().StartsWith(TEXT("SSpinBox"));
		});
		if (Found) return Found;
	}
	return nullptr;
}

void ScrollTo(const TSharedRef<SWidget>& Widget)
{
	for (TSharedPtr<SWidget> Around = Widget->GetParentWidget(); Around; Around = Around->GetParentWidget())
	{
		if (Around->GetType() != FName(TEXT("SScrollBox"))) continue;
		StaticCastSharedPtr<SScrollBox>(Around)->ScrollDescendantIntoView(Widget, false);
		return;
	}
}

bool Click(SWidget& Widget)
{
	FSlateApplication& Slate = FSlateApplication::Get();
	const FVector2f At = Widget.GetTickSpaceGeometry().GetAbsolutePositionAtCoordinates(FVector2f(0.5f, 0.5f));
	const auto Event = [&At](const TSet<FKey>& Down, const FKey& Changed) { return FPointerEvent(FSlateApplication::CursorPointerIndex, At, At, Down, Changed, 0.f, FModifierKeysState()); };
	Slate.ProcessMouseMoveEvent(Event({}, FKey()));
	if (!Widget.IsHovered() || !Widget.IsEnabled()) return false;
	Slate.ProcessMouseButtonDownEvent(nullptr, Event({EKeys::LeftMouseButton}, EKeys::LeftMouseButton));
	Slate.ProcessMouseButtonUpEvent(Event({}, EKeys::LeftMouseButton));
	return true;
}

void Type(const FString& Text, const FKey& Last)
{
	FSlateApplication& Slate = FSlateApplication::Get();
	const auto Write = [&Slate](TCHAR Character) { Slate.ProcessKeyCharEvent(FCharacterEvent(Character, FModifierKeysState(), 0u, false)); };
	Slate.ProcessKeyDownEvent(FKeyEvent(EKeys::End, FModifierKeysState(), 0u, false, 0u, 0u));
	Slate.ProcessKeyUpEvent(FKeyEvent(EKeys::End, FModifierKeysState(), 0u, false, 0u, 0u));
	// More backspaces than any number in a field has digits.
	for (int32 I = 0; I < 12; ++I) Write(TEXT('\b'));
	for (int32 I = 0; I < Text.Len(); ++I) Write(Text[I]);
	Slate.ProcessKeyDownEvent(FKeyEvent(Last, FModifierKeysState(), 0u, false, 0u, 0u));
	Slate.ProcessKeyUpEvent(FKeyEvent(Last, FModifierKeysState(), 0u, false, 0u, 0u));
}
}
