#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "LooksCheck.generated.h"

class ACameraActor;
class UGameModels;
class UPartInstances;
class USignPictures;

/** For -Looks=<folder>: takes a picture of each part that parts.txt in there lists, to put beside the game's icons. Only exists for that. */
UCLASS()
class ULooksCheck : public UTickableWorldSubsystem
{
	GENERATED_BODY()

public:
	virtual bool ShouldCreateSubsystem(UObject* Outer) const override;
	virtual void OnWorldBeginPlay(UWorld& World) override;
	virtual void Tick(float DeltaSeconds) override;
	virtual TStatId GetStatId() const override;

private:
	void Show(const FString& Type);

	UPROPERTY()
	TObjectPtr<ACameraActor> Camera;
	UPROPERTY()
	TObjectPtr<UGameModels> Game;
	UPROPERTY()
	TObjectPtr<UPartInstances> Shown;
	UPROPERTY()
	TObjectPtr<USignPictures> Signs;
	FString Folder, Swatch, Finish;
	TArray<FString> Parts, SignLines;
	int32 Copies = 1, Next = 0, Frames = 0;
	/** Turns the camera around the part. */
	double Turn = 0;
	double Time = 0, Drawn = 0;
	bool bTaken = false, bDone = false;
};
