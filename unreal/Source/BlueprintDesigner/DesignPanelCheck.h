#pragma once

#include "CoreMinimal.h"

class SWidget;
struct FKey;

/** Uses a panel as a person would, for -Check=<folder>: with a pointer and a keyboard that Slate can't tell from real ones. */
namespace DesignPanelCheck
{
/** The button with this text, in the panel or in an open menu. */
TSharedPtr<SWidget> FindButton(const FString& Text);
/** The closed menu that shows this text. An open one can cover it and offer the same text, so the two are kept apart. */
TSharedPtr<SWidget> FindMenu(const FString& Text);
/** The menu or the number field beside this label. */
TSharedPtr<SWidget> FindField(const FString& Label);
/** Scrolls the panel or menu that it is in. It takes a frame before the widget is there. */
void ScrollTo(const TSharedRef<SWidget>& Widget);
/** False if the pointer doesn't reach the widget, because it is covered, off the screen or disabled. */
bool Click(SWidget& Widget);
/** Replaces the text of the field that was clicked, and then presses this key: Enter, or Tab to leave the panel. */
void Type(const FString& Text, const FKey& Last);
}
