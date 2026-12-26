#pragma once

#include "CoreMinimal.h"
#include "Widgets/SCompoundWidget.h"

struct FHandItem;
class FDesignerScreens;

/** The ten slots of the hotbar around the middle, for a controller. FPlayKeys::Ring tells what the stick points at. */
class SHotbarRing : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SHotbarRing) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);

private:
	FHandItem ItemIn(int32 Slot) const;
	FText Middle() const;

	/** Owns this widget, so it outlives it. */
	FDesignerScreens* Screens = nullptr;
};
