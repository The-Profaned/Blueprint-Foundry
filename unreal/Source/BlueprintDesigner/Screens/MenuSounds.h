#pragma once

#include "CoreMinimal.h"

class FDesignerScreens;
class SWidget;

/**
 * What the game plays when something in a menu is pointed at or clicked. UBuildSounds plays it, if the person has the sounds. It watches the buttons under the cursor, so that a new button needs nothing for it.
 */
class FMenuSounds
{
public:
	explicit FMenuSounds(FDesignerScreens& InScreens) : Screens(InScreens) {}

	void Tick();
	/** The left mouse button, or what stands for it. It is a click when it comes up where it went down. */
	void Down();
	void Up();
	/** The game's events that were played, only for a check. */
	TArray<FString> Heard;

private:
	TSharedPtr<SWidget> Button() const;
	void Play(const TCHAR* Event);

	FDesignerScreens& Screens;
	TWeakPtr<SWidget> Over, Pressed;
	FName OverTag;
	/** In the wheel of similar parts, or the ring of the hotbar. */
	FString Pointed;
};
