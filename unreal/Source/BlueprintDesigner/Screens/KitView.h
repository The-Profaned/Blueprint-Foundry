#pragma once

#include "CoreMinimal.h"

class ACameraActor;
class ADesignerPawn;
class FJsonObject;

/** Shows one piece of a railroad kit in the designer in place of the open blueprint, seen from outside. */
class FKitView
{
public:
	explicit FKitView(ADesignerPawn& InPawn) : Pawn(InPawn) {}

	/** Looks at the open blueprint, until there is a piece. */
	void Open();
	/** Everything is again as it was. */
	void Close();
	/** The helper's `kitPiece`. Every one has to come here, also when it is too late, because a shape is sent only once. */
	void Show(const FJsonObject& Piece);
	/** Leaves the designer empty. */
	void Clear();

	/** In degrees. */
	void Turn(double Yaw, double Pitch);
	/** Closer for more than zero. */
	void Zoom(float Steps);
	/** Puts the camera in its place. `Behind` is how much of the picture's width is behind the panel on the left. */
	void Look(float Behind, float DeltaSeconds);

private:
	/** Gives the box around it. */
	FBox Draw(const FJsonObject& Piece);
	void TakeAway();
	void SetHidden(bool bHide);
	void SetRoom(const FVector& Size);

	ADesignerPawn& Pawn;
	TWeakObjectPtr<ACameraActor> Camera;
	/** The parts of the piece on screen. None of the open blueprint has the same. */
	TArray<FString> Ids;
	bool bHidden = false;
	/** Where the player stood. */
	FVector Stood = FVector::ZeroVector;
	/** What to look at, and where the camera looks on its way there: the middle, and how far that is from the corners. */
	FBox Around{ForceInit};
	FVector Middle = FVector::ZeroVector;
	double Reach = 0;
	FVector Room = FVector::ZeroVector;
	FRotator From = FRotator(-28, -78, 0);
	/** 1 has all of it in the picture. */
	float Near = 1;
};
