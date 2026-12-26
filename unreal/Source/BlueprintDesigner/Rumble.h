#pragma once

#include "CoreMinimal.h"
#include "GameFramework/ForceFeedbackEffect.h"
#include "UObject/StrongObjectPtr.h"

class ADesignerPawn;
class FJsonObject;

enum class ERumble : uint8 { Build, Rotate, Sample, Dismantle, Apply, Slide, Count };

/** Shakes the controller when something is done, as strong and as long as the game does. */
class FRumble
{
public:
	explicit FRumble(ADesignerPawn& InPawn);

	/** Follows a slide and a dismantle click that is held. A controller that isn't used stays still. */
	void Tick(bool bInPad);
	/** Every answer of the helper, after the hands have taken it. */
	void Hear(const FJsonObject& Reply);
	/** The button that takes the same part was pressed. The answer tells whether there was one. */
	void Sampling();
	void Play(ERumble Which);

	/** What the controller did last, for a check. */
	TOptional<ERumble> Felt;

private:
	class APlayerController* Player() const;

	TWeakObjectPtr<ADesignerPawn> Pawn;
	TStrongObjectPtr<UForceFeedbackEffect> Effects[int32(ERumble::Count)];
	bool bPad = false, bSlid = false;
	/** How far the dismantle click was in the last frame. */
	float Held = 0;
	FString InHand;
	double SampleUntil = 0;
};
