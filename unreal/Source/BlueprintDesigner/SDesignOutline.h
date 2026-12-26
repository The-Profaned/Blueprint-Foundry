#pragma once

#include "CoreMinimal.h"
#include "Widgets/DeclarativeSyntaxSupport.h"
#include "Widgets/SLeafWidget.h"

class UDesignTools;

/** Draws the edges of the part that was brought into view on top of everything, so that it stands out among the parts around it. */
class SDesignOutline : public SLeafWidget
{
public:
	SLATE_BEGIN_ARGS(SDesignOutline) {}
		SLATE_ARGUMENT(TWeakObjectPtr<UDesignTools>, Tools)
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs);
	virtual FVector2D ComputeDesiredSize(float Scale) const override;
	virtual int32 OnPaint(const FPaintArgs& Args, const FGeometry& Geometry, const FSlateRect& Culling, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle& Look, bool bParentEnabled) const override;

private:
	TWeakObjectPtr<UDesignTools> Tools;
};
