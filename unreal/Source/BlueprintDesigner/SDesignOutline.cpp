#include "SDesignOutline.h"

#include "DesignTools.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Rendering/DrawElements.h"

namespace DesignOutline
{
const FLinearColor Bright(1, 0.55f, 0.1f), Dark(0, 0, 0, 0.6f);
constexpr float Thin = 2, Thick = 6;
/** At first the lines swell a few times, to draw the eye. In seconds. */
constexpr double PulseTime = 2.4, PulseLength = 0.8;
/** Closer to the eye than this, in cm, a line can't be put on the screen. */
constexpr double Nearest = 5;
}

void SDesignOutline::Construct(const FArguments& InArgs)
{
	Tools = InArgs._Tools;
	// The buttons and the world behind it get the clicks.
	SetVisibility(EVisibility::HitTestInvisible);
}

FVector2D SDesignOutline::ComputeDesiredSize(float) const
{
	return FVector2D::ZeroVector;
}

int32 SDesignOutline::OnPaint(const FPaintArgs&, const FGeometry& Geometry, const FSlateRect&, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle&, bool) const
{
	const UDesignTools* Now = Tools.Get();
	const APlayerController* Player = Now && !Now->Outline().IsEmpty() ? Now->GetWorld()->GetFirstPlayerController() : nullptr;
	if (!Player) return Layer;
	FVector Eye;
	FRotator View;
	Player->GetPlayerViewPoint(Eye, View);
	const FVector Ahead = View.Vector();
	const double Since = Now->SinceBrought();
	const double Swell = Since < DesignOutline::PulseTime ? FMath::Square(FMath::Sin(Since / DesignOutline::PulseLength * UE_DOUBLE_PI)) : 0;
	const float Thickness = FMath::Lerp(DesignOutline::Thin, DesignOutline::Thick, static_cast<float>(Swell)) * Geometry.Scale;

	for (const TPair<FVector, FVector>& Edge : Now->Outline())
	{
		FVector From = Edge.Key, To = Edge.Value;
		// What is behind the eye would land anywhere on the screen, so the line ends just before it.
		const double Front = ((From - Eye) | Ahead) - DesignOutline::Nearest, Back = ((To - Eye) | Ahead) - DesignOutline::Nearest;
		if (Front <= 0 && Back <= 0) continue;
		if (Front < 0) From = FMath::Lerp(From, To, Front / (Front - Back));
		else if (Back < 0) To = FMath::Lerp(To, From, Back / (Back - Front));
		FVector2D Start, End;
		if (!Player->ProjectWorldLocationToScreen(From, Start, true) || !Player->ProjectWorldLocationToScreen(To, End, true)) continue;
		// The screen is in pixels, and Slate scales them once more.
		const TArray<FVector2f> Points = {FVector2f(Start / Geometry.Scale), FVector2f(End / Geometry.Scale)};
		// Dark around the bright line, so that it shows on anything.
		FSlateDrawElement::MakeLines(Out, Layer + 1, Geometry.ToPaintGeometry(), Points, ESlateDrawEffect::None, DesignOutline::Dark, true, Thickness + 2 * Geometry.Scale);
		FSlateDrawElement::MakeLines(Out, Layer + 2, Geometry.ToPaintGeometry(), Points, ESlateDrawEffect::None, DesignOutline::Bright, true, Thickness);
	}
	return Layer + 2;
}
