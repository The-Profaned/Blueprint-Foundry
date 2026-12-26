#pragma once

#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "GameModels.h"
#include "ThrownItems.h"
#include "PartView.generated.h"

class UBuildEffect;
class UConnectionMarks;
class UInstancedStaticMeshComponent;
class UMaterialInstanceDynamic;
class UMaterialInterface;
class UJumpArcs;
class UJumpPads;
class UTubeRide;
class UMovingDoors;
class UPartInstances;
class UPartSolids;
class UProceduralMeshComponent;
class USignPictures;
class USolidPart;
class UStaticMesh;
class UStaticMeshComponent;

/** How one part is shown. */
USTRUCT()
struct FShownPart
{
	GENERATED_BODY()

	/** The part's plain shape. It is what the pointer hits, and is hidden behind a model. */
	UPROPERTY()
	TObjectPtr<UProceduralMeshComponent> Shape;
	/** What stops the player. Null if nothing of the part does. */
	UPROPERTY()
	TObjectPtr<USolidPart> Solid;
	/** The models that make up the part, but for those that many parts share: UPartInstances draws these. A line has one for each bent piece. */
	UPROPERTY()
	TArray<TObjectPtr<UStaticMeshComponent>> Pieces;
	/** Where each of these models sits in a hologram, which moves as a whole. */
	TArray<FTransform> Places;
	/** Where a jump pad throws the player from. */
	TOptional<FTransform> Launch;
	/** The materials to go back to after a highlight that replaced them, slot by slot. */
	UPROPERTY()
	TArray<TObjectPtr<UMaterialInterface>> OwnPaints;
};

/** How parts are shown in one highlight color. */
USTRUCT()
struct FHighlight
{
	GENERATED_BODY()

	FLinearColor Color;
	/** For models. For parts about to be dismantled it replaces their materials, otherwise it lies thinly over them. */
	UPROPERTY()
	TObjectPtr<UMaterialInstanceDynamic> Paint;
	/** For plain shapes, which can't have anything over their paint. */
	UPROPERTY()
	TObjectPtr<UMaterialInstanceDynamic> ShapePaint;
	bool bReplaces = false;
};

/** How a part that was just built, or is about to be dismantled, looks. Only good during the call. */
struct FPartLook
{
	const FString& Id;
	/** Its class path. Only told when it is built. */
	FString Type;
	FTransform At;
	/** The meshes it shares with other parts, each at Draw.At * At, and their paint. */
	TConstArrayView<FPartDraw> Draws;
	FPartPaint Paint{InPlace, 0.f};
	/** Its own models, such as the bent pieces of a belt. They are still there, in their own materials, and go away right after OnDismantle. */
	TConstArrayView<TObjectPtr<UStaticMeshComponent>> Pieces;
	/** What everything built in one go costs together. */
	TConstArrayView<FItemCost> Cost;
};
DECLARE_MULTICAST_DELEGATE_OneParam(FOnPart, const FPartLook&);

/** Draws the parts of the open blueprint and the hologram, exactly as the helper lists them. */
UCLASS(Config = Game)
class UPartView : public UActorComponent
{
	GENERATED_BODY()

public:
	virtual void BeginPlay() override;

	/** Takes away and adds the parts that a reply lists. */
	void Apply(const FJsonObject& Change);
	void Clear();
	/**
	 * For the effects: a part was built, and is on screen now, or is about to be dismantled, and still is.
	 * Not for opening a blueprint, undo or redo, nor for a part that only changes, such as its paint or place.
	 * An upgrade dismantles the old part and builds another.
	 */
	FOnPart OnBuilt, OnDismantle;
	/** Keeps the shapes in a reply. Each is sent once, so no reply may be skipped. */
	void LearnShapes(const FJsonObject& Reply);
	/** Shows the hologram in a reply: `ghosts` like the parts of a change, `state`, `targets` to click next, and the part it `replaces`. */
	/** The legs of new parts reach down to what is under them. Others have feet of their own. */
	void ShowGhosts(const FJsonObject& Reply, bool bNew = false);
	void HideGhost();
	/** Of holograms by their place, the feet under which the ground is at another height, as the helper takes them. */
	TArray<TSharedPtr<FJsonValue>> GhostFeet() const;
	/** Hides or shows a part's models, not its plain shape. */
	void SetHidden(const FString& Id, bool bHidden);
	/** The same for a part that the build gun still makes, so that the two don't get in each other's way. */
	void SetBuilding(const FString& Id, bool bBuilding);
	/** Shows a building that isn't a part of the blueprint in place of the last one. Null for none. False if there is no model for it. */
	bool ShowBuilding(const TCHAR* Type, const FTransform& At, const FVector& StorageBox);
	/** Stands for parts about to be dismantled. They look like holograms, in the color from FPlaySettings. */
	static constexpr FLinearColor Dismantle = FLinearColor(1, 0.183f, 0);
	/** Tints exactly these parts, and leaves parts in other colors alone. */
	void Highlight(const TSet<FString>& Ids, const FLinearColor& Color = Dismantle);
	/** A part's model by its class path. Null without a usable one. */
	UStaticMesh* ModelFor(const FString& Type);
	int32 Num() const { return Parts.Num(); }
	const TMap<FString, FShownPart>& All() const { return Parts; }
	const TArray<FShownPart>& Holograms() const { return Ghosts; }
	/** Where a jump pad in hand throws the player. */
	TOptional<FVector> GetLanding() const;
	/** Points out the front of the holograms, along X of a place on the ground there, until they are shown anew. */
	void ShowFront(const FTransform& At);

	const UConnectionMarks& GetMarks() const { return *Marks; }
	UMovingDoors& GetDoors() const { return *Doors; }
	UTubeRide& GetTubes() const { return *Tubes; }

	/** Draws signs, also for the screens. */
	USignPictures& GetSigns() const { return *Signs; }

	/** The folder with parts.json, the models and the icons from the person's own game. */
	UPROPERTY(Config)
	FString ModelsFolder;
	/** The same at full quality, as the game has it. Without it, parts are drawn from the folder above. */
	UPROPERTY(Config)
	FString LooksFolder;
	/** What parts.json says: files by class path. Null without the folder. */
	TSharedPtr<FJsonObject> ModelFiles;

private:
	void Remove(const FString& Id);
	void Tell(const FOnPart& Event, const FString& Id, const FString& Type = FString(), TConstArrayView<FItemCost> Cost = {});
	/** Loads a file from the models folder once. Null if it can't be used. */
	UStaticMesh* ModelFrom(const FString& File);
	/** Makes a part's models, all with one paint if there is one. They stand where the part is. */
	void MakePieces(const FJsonObject& Part, UMaterialInterface* Paint, FShownPart& Shown, const TMap<int32, double>& Ground);
	/** How far above a part the ground under each of its feet is, as the game measures it when it builds one. */
	TMap<int32, double> GroundUnder(const FString& Type, const FTransform& At) const;
	/** The game's own meshes for each piece of a part. Empty if any is missing. */
	TArray<TArray<FPartDraw>> DrawsOf(const FJsonObject& Part);
	/** Draws a placed part with the game's own meshes and paint. Only bent pieces get a component. False if any is missing. */
	bool DrawPart(const FJsonObject& Part, FShownPart& Shown);
	/** Where a pipe's flow indicator has room, among the places the helper lists for it. Null without one. */
	const TArray<TSharedPtr<FJsonValue>>* FreePlace(const FJsonObject& Piece, const FTransform& At, const USolidPart* Own) const;
	/** Without a look, the part gets its own materials back. */
	void SetHighlight(const FString& Id, const FHighlight* Look);
	void ShowTargets(const FJsonObject& Reply);
	/** The boxes around the hologram and the buildings near it. */
	void ShowClearance(const FJsonObject& Reply);

	UPROPERTY()
	TMap<FString, FShownPart> Parts;
	/** Models by file name. Null for one that can't be used. */
	UPROPERTY()
	TMap<FString, TObjectPtr<UStaticMesh>> Models;
	UPROPERTY()
	TObjectPtr<UGameModels> Looks;
	UPROPERTY()
	TObjectPtr<USignPictures> Signs;
	UPROPERTY()
	TObjectPtr<UPartInstances> Instances;
	UPROPERTY()
	TObjectPtr<UBuildEffect> Effect;
	UPROPERTY()
	TObjectPtr<UPartSolids> Solids;
	/** Of the building around the blueprint. */
	UPROPERTY()
	TObjectPtr<USolidPart> Walls;
	UPROPERTY()
	TArray<FShownPart> Ghosts;
	UPROPERTY()
	TObjectPtr<UInstancedStaticMeshComponent> Targets;
	UPROPERTY()
	TObjectPtr<UInstancedStaticMeshComponent> Clearance;
	UPROPERTY()
	TObjectPtr<UJumpArcs> Arcs;
	UPROPERTY()
	TObjectPtr<UJumpPads> Pads;
	UPROPERTY()
	TObjectPtr<UTubeRide> Tubes;
	/** The arrow at the front of a blueprint in hand. */
	UPROPERTY()
	TObjectPtr<UStaticMeshComponent> Front;
	UPROPERTY()
	TObjectPtr<UConnectionMarks> Marks;
	UPROPERTY()
	TObjectPtr<UMovingDoors> Doors;
	UPROPERTY()
	TObjectPtr<UMaterialInstanceDynamic> GhostPaint;
	UPROPERTY()
	TArray<FHighlight> Highlights;
	UPROPERTY()
	TObjectPtr<UMaterialInstanceDynamic> PartPaint;

	TMap<FString, TArray<FVector>> Shapes;
	/** Highlighted parts, and which of Highlights each has. */
	TMap<FString, int32> Highlighted;
	/** For each ghost, the ground under its feet, and the place where that is. */
	TArray<TMap<int32, double>> GhostGround;
	TArray<TArray<TSharedPtr<FJsonValue>>> GhostPlaces;
	/** What the ghosts look like, so that ones that only move are not made again. */
	FString GhostLook;
	/** The placed part that the ghost stands in for, hidden so that the two don't flicker in one place. */
	FString Replaced;
};

/** The ten numbers that the helper writes for a place. */
FTransform ToTransform(const TArray<TSharedPtr<FJsonValue>>& N);
UMaterialInstanceDynamic* MakeHologramPaint(const FLinearColor& Color, UObject* Outer);
/** A color that needs no light, thin enough to see through or not. */
UMaterialInstanceDynamic* MakeTint(const FLinearColor& Color, float Cover, UObject* Outer);

/** Shows triangles whose corners run counter-clockwise seen from outside, in cm, as an actor's own. */
UProceduralMeshComponent* MakeShape(AActor* Owner, const TArray<FVector>& Corners, UMaterialInterface* Material, bool bCollides, const FTransform& At = FTransform::Identity, bool bVisible = true);
