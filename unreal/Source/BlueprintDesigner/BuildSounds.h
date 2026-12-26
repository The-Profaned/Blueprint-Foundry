#pragma once

#include "BuildHands.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "Engine/EngineBaseTypes.h"
#include "Subsystems/WorldSubsystem.h"
#include "BuildSounds.generated.h"

class ADesignerPawn;
class UAudioComponent;
class USoundWaveProcedural;

/** A sound as it is stored, 16 bits a sample. */
struct FSoundData
{
	TArray<uint8> Bytes;
	int32 Rate = 0, Channels = 0;
	double Seconds() const { return Bytes.Num() / (2.0 * Rate * Channels); }
};

/** One sound that is playing. */
USTRUCT()
struct FVoice
{
	GENERATED_BODY()

	UPROPERTY()
	TObjectPtr<UAudioComponent> Player;
	UPROPERTY()
	TObjectPtr<USoundWaveProcedural> Wave;
	/** Only for one that starts over. */
	TSharedPtr<FSoundData> Loop;
	/** What started it, for the events that stop that. */
	int64 Start = 0;
	double Ends = 0;
};

/**
 * Plays the game's own sounds for building, painting, dismantling and walking. They come from the person's own copy of
 * the game, as sounds/sounds.json in the folder with the looks says. docs/look-and-feel.md describes it. Without that, nothing is heard.
 * It only listens to the player and the hands.
 */
UCLASS()
class UBuildSounds : public UTickableWorldSubsystem
{
	GENERATED_BODY()

public:
	virtual bool DoesSupportWorldType(const EWorldType::Type Type) const override { return Type == EWorldType::Game || Type == EWorldType::PIE; }
	virtual void Deinitialize() override;
	virtual void Tick(float DeltaSeconds) override;
	virtual TStatId GetStatId() const override;

	/** One of the game's events, such as Play_UI_MainMenu_Click. Number is what some choose their sound by, such as the size of what is built. */
	void Play(const TCHAR* Event, double Number = -1);

private:
	/** How loud, how high and how dull. Each adds to that of what it is in. */
	struct FTone
	{
		double Db = 0, Cents = 0, LowPass = 0, HighPass = 0;
		/** What a switch with limits chooses by. Below zero for none. */
		double Number = -1;
	};
	/** Something that starts later. */
	struct FNext
	{
		double At = 0;
		TSharedPtr<FJsonObject> Node;
		FTone Tone;
		int64 Start = 0;
		float Fade = 0;
		/** For a list that plays on by itself: the order it goes in, the next one, and how often it still starts over. Below 0 is for ever. */
		TArray<int32> Order;
		int32 Step = 0, Times = 0;
	};

	void Open(ADesignerPawn& Player);
	void Hear(const FJsonObject& Reply);
	/** What is in the player's hands, whichever tool put it there. */
	FHandsState Hands();
	void ListenToHands();
	void ListenToFeet(float DeltaSeconds);
	/** What the player stands on, as in the game's names of surfaces. */
	FString Surface() const;
	/** Starts a node of sounds.json, and says for how long it plays. */
	double Begin(const TSharedPtr<FJsonObject>& Node, FTone Tone, int64 Start, float Fade);
	/** Starts the next one of a list that plays on by itself. */
	void GoOn(FNext Next);
	double PlayData(int64 Id, const FTone& Tone, bool bLoop, int64 Start, float Fade);
	void Stop(int64 Start, float Fade);
	TSharedPtr<FSoundData> Load(int64 Id, double LowPass, double HighPass);

	TWeakObjectPtr<ADesignerPawn> Pawn;
	FString Folder;
	TSharedPtr<FJsonObject> Events, Built, Surfaces;
	TMap<FString, TSharedPtr<FSoundData>> Loaded;
	/** The last pick of each list, as the game doesn't play the same one twice in a row. */
	TMap<const FJsonObject*, int32> Last;
	UPROPERTY()
	TArray<FVoice> Voices;
	TArray<FNext> Waiting;
	/** The class of each part, by its id. */
	TMap<FName, FString> Types;

	/** The hands and the player as they were. */
	FHandsState Was;
	double PlaceSince = 0, Sampled = -1, Tapped = -1, Turned = -1, Zooped = -1, Emptied = -1;
	FString Near;
	/** Where the first part of a blueprint in hand is. */
	FString Carried;
	bool bHums = false, bChanged = false, bWasSliding = false;
	TEnumAsByte<EMovementMode> WasMoving = MOVE_None;
	/** How much of a step is done. */
	double Stride = 0;
	/** Seconds in the air. */
	double InAir = 0;
	bool bSprints = false;
};
