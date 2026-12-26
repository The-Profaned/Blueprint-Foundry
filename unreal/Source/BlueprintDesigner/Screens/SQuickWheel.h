#pragma once

#include "BuildHands.h"
#include "CoreMinimal.h"
#include "Widgets/SCompoundWidget.h"

class FDesignerScreens;
class SConstraintCanvas;

/**
 * What is like the thing in hand, in a ring around the crosshair while E is held. The part in the
 * direction of the mouse is taken when E is let go. It never takes a click: those are for the materials.
 */
class SQuickWheel : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SQuickWheel) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** Fills the ring before it is measured. */
	virtual bool CustomPrepass(float LayoutScaleMultiplier) override;
	virtual void Tick(const FGeometry& Geometry, const double Time, const float DeltaSeconds) override;

private:
	void Fill();
	FText Middle() const;

	/** Owns this widget, so it outlives it. */
	FDesignerScreens* Screens = nullptr;
	TSharedPtr<SConstraintCanvas> Ring;
	/** What the ring shows, and in which direction each one is: clockwise from the top. */
	TArray<FSimilar> Shown;
	TArray<float> Angles;
	int32 Pointed = INDEX_NONE;
	/** The settings that it was filled with. */
	bool bNames = false;
	double HudSize = 0;
};
