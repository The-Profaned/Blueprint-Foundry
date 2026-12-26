#include "Rumble.h"

#include "BuildHands.h"
#include "DesignerPawn.h"
#include "GameFramework/PlayerController.h"
#include "PlayerMovement.h"
#include "PlaySettings.h"

namespace
{
/** Seconds and strength, as in the game's FF_BuildGun_* and FF_Player_Slide. Before the first one it is as strong as there. */
using FCurve = std::initializer_list<FVector2f>;

struct FMotors
{
	/** The small ones buzz, the large ones thump. */
	FCurve Small, Large;
};

const FMotors& MotorsOf(ERumble Which)
{
	static const FMotors Click = {{{0.0583f, 0}, {0.0683f, 0.5f}, {0.1332f, 0.5f}, {0.1432f, 0}}, {}};
	static const FMotors Rotate = {{{0.0462f, 0.2f}, {0.0562f, 0}}, {}};
	static const FMotors Dismantle = {{{0.7032f, 0.1f}, {0.7064f, 0}}, {{0.5906f, 0}, {0.594f, 0.5f}, {0.7989f, 0.5f}, {0.8008f, 0}}};
	static const FMotors Slide = {{{0.1f, 1}, {0.12f, 0}}, {}};
	return Which == ERumble::Rotate ? Rotate : Which == ERumble::Dismantle ? Dismantle : Which == ERumble::Slide ? Slide : Click;
}

FName TagOf(ERumble Which)
{
	return FName(TEXT("Rumble"), int32(Which) + 1);
}
}

FRumble::FRumble(ADesignerPawn& InPawn) : Pawn(&InPawn) {}

APlayerController* FRumble::Player() const
{
	return Pawn.IsValid() ? Pawn->GetController<APlayerController>() : nullptr;
}

void FRumble::Play(ERumble Which)
{
	const FPlaySettings& Settings = FPlaySettings::Get();
	if (!bPad || !Settings.bRumble || Settings.RumbleStrength <= 0 || !Player()) return;
	TStrongObjectPtr<UForceFeedbackEffect>& Effect = Effects[int32(Which)];
	if (!Effect)
	{
		Effect.Reset(NewObject<UForceFeedbackEffect>());
		const auto Add = [&Effect](const FCurve& Curve, bool bLarge)
		{
			if (Curve.size() == 0) return;
			FForceFeedbackChannelDetails& Motors = Effect->ChannelDetails.AddDefaulted_GetRef();
			Motors.bAffectsLeftLarge = Motors.bAffectsRightLarge = bLarge;
			Motors.bAffectsLeftSmall = Motors.bAffectsRightSmall = !bLarge;
			for (const FVector2f& Point : Curve) Motors.Curve.GetRichCurve()->AddKey(Point.X, Point.Y);
		};
		Add(MotorsOf(Which).Small, false);
		Add(MotorsOf(Which).Large, true);
	}
	Player()->ForceFeedbackScale = Settings.RumbleStrength / FPlaySettings::MostRumble;
	FForceFeedbackParameters How;
	How.Tag = TagOf(Which);
	Player()->ClientPlayForceFeedback(Effect.Get(), How);
	Felt = Which;
}

void FRumble::Sampling()
{
	SampleUntil = FPlatformTime::Seconds() + 1;
}

void FRumble::Hear(const FJsonObject& Reply)
{
	if (!Pawn.IsValid()) return;
	const FString Is = Reply.GetStringField(TEXT("is"));
	// A saved blueprint is placed by the tools for whole designs, and stays in hand. Undoing has nothing "done".
	if (Is == TEXT("changed") && Reply.HasField(TEXT("done")) && Pawn->GetTools().IsHolding()) return Play(ERumble::Build);
	if (Is != TEXT("hands")) return;
	const FHandsState& State = Pawn->GetHands().Get();
	// Dismantling is felt while the click is held.
	if (Reply.HasField(TEXT("change")) && State.Mode == EHands::Build) Play(ERumble::Build);
	else if (Reply.HasField(TEXT("change")) && State.Mode == EHands::Customize) Play(ERumble::Apply);
	else if (State.InHand.Id != InHand && !State.InHand.IsEmpty() && FPlatformTime::Seconds() < SampleUntil)
	{
		SampleUntil = 0;
		Play(ERumble::Sample);
	}
	InHand = State.InHand.Id;
}

void FRumble::Tick(bool bInPad)
{
	bPad = bInPad;
	if (!Player()) return;
	const UPlayerMovement* Movement = Cast<UPlayerMovement>(Pawn->GetCharacterMovement());
	const bool bSlides = Movement && Movement->IsSliding();
	if (bSlides && !bSlid) Play(ERumble::Slide);
	bSlid = bSlides;

	// How the game times this isn't in its data. The thump falls on the moment that the part goes, if it starts with the click.
	const float Now = Pawn->GetHands().Get().HoldProgress;
	if (Now > 0 && Held == 0) Play(ERumble::Dismantle);
	// Let go too early. Otherwise the thump ends by itself.
	else if (Now == 0 && Held > 0 && Held < 0.9f && Effects[int32(ERumble::Dismantle)]) Player()->ClientStopForceFeedback(Effects[int32(ERumble::Dismantle)].Get(), TagOf(ERumble::Dismantle));
	Held = Now;
}
