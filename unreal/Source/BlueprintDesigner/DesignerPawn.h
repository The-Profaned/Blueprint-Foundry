#pragma once

#include "CoreMinimal.h"
#include "DesignTools.h"
#include "GameFramework/Character.h"
#include "Helper.h"
#include "DesignerPawn.generated.h"

class ADesignerRoom;
class UBuildGunView;
class UBuildHands;
class UCameraComponent;
class USpotLightComponent;
class UPartView;
class UPlayerMovement;

/** Every answer of the helper, also those the pawn takes itself. */
DECLARE_MULTICAST_DELEGATE_OneParam(FOnHelperReply, const FJsonObject&);

/** The player in the designer room. Moving is in PlayerMovement, building in BuildHands. The helper decides what is allowed. */
UCLASS()
class ADesignerPawn : public ACharacter, public IDesignHost
{
	GENERATED_BODY()

public:
	ADesignerPawn(const FObjectInitializer& Init);
	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;

	FString Title() const;
	FString Message;
	/** Goes up with each message about something just done, as the same text may come again. */
	int32 Messages = 0;

	/** It isn't known yet whether there is unsaved work to bring back. */
	bool IsStarting() const { return Helper && bStarting; }
	bool HasBlueprint() const { return bHasBlueprint; }
	/** The field for trying saved blueprints out together. It can't be saved. */
	bool IsOpenArea() const { return bOpenArea; }
	/** Sends the helper a request. The answer comes to OnReply. */
	void Ask(const TCHAR* What, TFunctionRef<void(FJsonObject&)> Fill = [](FJsonObject&) {});
	virtual void AskHelper(const TCHAR* What, TFunctionRef<void(FJsonObject&)> Fill) override { Ask(What, Fill); }
	virtual bool IsHelperBusy() const override { return !Helper || Helper->Pending > 0; }
	bool IsHelperRunning() const { return Helper.IsValid(); }
	/** The helper answers in order, so the last one of these belongs to what was asked last. */
	int32 AnswersDue() const { return Helper ? Helper->Pending : 0; }
	virtual UPartView& PartsOnScreen() const override { return *Parts; }
	virtual void OpenBlueprints() override;
	FOnHelperReply OnReply;
	/** How far the stick for walking is pushed, right and ahead, up to 1. The screens fill it in, as they read the controller. */
	FVector2D Stick = FVector2D::ZeroVector;
	/** Takes an answer, and passes it on to OnReply. */
	void Take(const FJsonObject& Reply);
	/** Asks for a file with Windows' own window, and opens it. */
	void ChooseFile();
	void Open(const FString& Path);
	/** Answers `exists` when there is a file already and it may not be replaced. */
	void Save(const FString& Path, bool bReplace);
	/** Where Ctrl+S saves. Empty for a new blueprint, which has no name yet. */
	FString SavePath;
	UBuildHands& GetHands() const { return *Hands; }
	UBuildGunView& GetGun() const { return *Gun; }
	UPartView& GetParts() const { return *Parts; }
	ADesignerRoom& GetRoom() const { return *Room; }
	/** Of the open blueprint, in cm. */
	const FVector& GetRoomSize() const { return RoomSize; }
	UDesignTools& GetTools() const { return *Tools; }

private:
	void Move();
	void ReadKeys();
	void Hear(const FJsonObject& Reply);
	/** Puts the player at the near side of the room, looking in. */
	void Enter();
	void RunCheck(float DeltaSeconds);

	UPROPERTY()
	TObjectPtr<UCameraComponent> Camera;
	UPROPERTY()
	TObjectPtr<USpotLightComponent> Flashlight;
	UPROPERTY()
	TObjectPtr<UPlayerMovement> Movement;
	UPROPERTY()
	TObjectPtr<UBuildHands> Hands;
	UPROPERTY()
	TObjectPtr<UBuildGunView> Gun;
	UPROPERTY()
	TObjectPtr<UPartView> Parts;
	/** Selecting parts and changing them together. */
	UPROPERTY()
	TObjectPtr<UDesignTools> Tools;
	UPROPERTY()
	TObjectPtr<ADesignerRoom> Room;

	TUniquePtr<FHelper> Helper;
	bool bStarting = true;
	bool bHasBlueprint = false;
	bool bOpenArea = false;
	/** In cm. */
	FVector RoomSize = FVector::ZeroVector;
	/** When the blueprint was asked for, to log how long opening it takes. */
	double AskedToOpen = 0;
	/** The file that Ctrl+S may replace: this one was saved before, or the person was told about it. */
	FString MayReplace;
	/** Being told about it counts for a few seconds only. */
	double MayReplaceUntil = 0;
	/** What Ctrl+S last saved. Empty after a save from a screen, which asks its own question. */
	FString AskedHere;
	/** When jump was last pressed, to tell a double press. */
	double LastJump = -1;
	/** How high the eyes are above the feet. */
	float Eyes = 0;

	/** Where the check puts its pictures. Empty when it isn't running. */
	FString CheckFolder;
	float CheckTime = 0;
	int32 CheckStep = 0;
	int32 CheckParts = 0;
	int32 CheckRow = 0;
	uint64 CheckFrame = 0;
	FVector CheckFrom = FVector::ZeroVector;
};
