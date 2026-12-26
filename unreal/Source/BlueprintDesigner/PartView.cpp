#include "PartView.h"

#include "BuildEffect.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/SplineMeshComponent.h"
#include "ConnectionMarks.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "GameModels.h"
#include "GlbMaterial.h"
#include "GlbModel.h"
#include "JumpArcs.h"
#include "JumpPads.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"
#include "ModelsFolder.h"
#include "MovingDoors.h"
#include "PartInstances.h"
#include "PartSolids.h"
#include "PlaySettings.h"
#include "ProceduralMeshComponent.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "SignPictures.h"
#include "TubeRide.h"

namespace
{
const FLinearColor Plain(0.35f, 0.37f, 0.4f), TargetGlow(0.98f, 0.58f, 0.29f);
constexpr double TargetSize = 0.3;
/** How far away the ways of placed jump pads still show, from the game's hologram. */
constexpr double ArcReach = 10000;
// Bright enough to stand out, and dark enough that a part's own surface still shows.
constexpr float TintGlow = 0.4f, TintCover = 0.25f;
}

FTransform ToTransform(const TArray<TSharedPtr<FJsonValue>>& N)
{
	if (N.Num() != 10) return FTransform::Identity;
	const auto At = [&N](int32 I) { return N[I]->AsNumber(); };
	return FTransform(FQuat(At(3), At(4), At(5), At(6)), FVector(At(0), At(1), At(2)), FVector(At(7), At(8), At(9)));
}

namespace
{
/** A bend is start, its tangent, end, its tangent and up. */
USplineMeshComponent* MakeBent(AActor* Owner, UStaticMesh* Mesh, const TArray<TSharedPtr<FJsonValue>>& Bend)
{
	const auto Point = [&Bend](int32 I) { return FVector(Bend[I * 3]->AsNumber(), Bend[I * 3 + 1]->AsNumber(), Bend[I * 3 + 2]->AsNumber()); };
	USplineMeshComponent* Bent = NewObject<USplineMeshComponent>(Owner);
	Bent->SetMobility(EComponentMobility::Movable);
	Bent->SetStaticMesh(Mesh);
	Bent->SetSplineUpDir(Point(4), false);
	Bent->SetStartAndEnd(Point(0), Point(1), Point(2), Point(3));
	Bent->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	return Bent;
}

/** The ground under those feet of a part that don't stand level, by their number. */
TMap<int32, double> FeetIn(const FJsonObject& Part)
{
	TMap<int32, double> Ground;
	const TArray<TSharedPtr<FJsonValue>>* Feet;
	if (Part.TryGetArrayField(TEXT("feet"), Feet))
		for (const TSharedPtr<FJsonValue>& Foot : *Feet) Ground.Add(Foot->AsArray()[0]->AsNumber(), Foot->AsArray()[1]->AsNumber());
	return Ground;
}

void SetHologramColor(UMaterialInstanceDynamic* Paint, const FLinearColor& Color)
{
	Paint->SetVectorParameterValue(TEXT("Color"), Color);
	// The rest is for the plain paint that stands in for the hologram material. It glows a little, so that it reads the same in shadow.
	Paint->SetVectorParameterValue(TEXT("BaseColorFactor"), Color.CopyWithNewOpacity(0.5f));
	Paint->SetVectorParameterValue(TEXT("EmissiveFactor"), Color * 0.5f);
}

}

UMaterialInstanceDynamic* MakeHologramPaint(const FLinearColor& Color, UObject* Outer)
{
	UMaterialInterface* Hologram = FPackageName::DoesPackageExist(TEXT("/Game/Hologram")) ? LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Hologram.Hologram")) : nullptr;
	UMaterialInstanceDynamic* Paint = Hologram ? UMaterialInstanceDynamic::Create(Hologram, Outer) : MakePaint(Color.CopyWithNewOpacity(0.5f), Outer);
	SetHologramColor(Paint, Color);
	return Paint;
}

UMaterialInstanceDynamic* MakeTint(const FLinearColor& Color, float Cover, UObject* Outer)
{
	UMaterialInstanceDynamic* Paint = UMaterialInstanceDynamic::Create(LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Tint.M_Tint")), Outer);
	Paint->SetVectorParameterValue(TEXT("Tint"), Color);
	Paint->SetScalarParameterValue(TEXT("Cover"), Cover);
	return Paint;
}

namespace
{
void Destroy(FShownPart& Shown)
{
	if (Shown.Shape) Shown.Shape->DestroyComponent();
	if (Shown.Solid) Shown.Solid->DestroyComponent();
	for (UStaticMeshComponent* Piece : Shown.Pieces) Piece->DestroyComponent();
}
}

void UPartView::BeginPlay()
{
	Super::BeginPlay();
	PartPaint = MakePaint(Plain, this);
	GhostPaint = MakeHologramPaint(FPlaySettings::Get().Fits, this);
	Looks = NewObject<UGameModels>(this);
	const bool bFull = Looks->Open(LooksFolder);
	Solids = NewObject<UPartSolids>(this);
	Solids->Open(LooksFolder);
	Signs = NewObject<USignPictures>(this);
	Signs->Open(Looks);
	Instances = NewObject<UPartInstances>(GetOwner());
	Instances->RegisterComponent();
	if (bFull)
	{
		Effect = NewObject<UBuildEffect>(GetOwner());
		Effect->RegisterComponent();
		Effect->Watch(*this, *Looks);
	}
	Arcs = NewObject<UJumpArcs>(GetOwner());
	Pads = NewObject<UJumpPads>(GetOwner());
	Pads->RegisterComponent();
	Tubes = NewObject<UTubeRide>(GetOwner());
	Tubes->RegisterComponent();
	Marks = NewObject<UConnectionMarks>(GetOwner());
	Marks->RegisterComponent();
	Doors = NewObject<UMovingDoors>(GetOwner());
	Doors->Signs = Signs;
	Doors->RegisterComponent();
	ModelsFolder = FindModelsFolder(ModelsFolder);
	FString List;
	if (FFileHelper::LoadFileToString(List, *(ModelsFolder / TEXT("parts.json"))))
		FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(List), ModelFiles);
	Tubes->Arrow = ModelFrom(TEXT("models/Mark_Way.glb"));
}

void UPartView::Clear()
{
	TArray<FString> Ids;
	Parts.GetKeys(Ids);
	for (const FString& Id : Ids) Remove(Id);
	Doors->Clear();
	Shapes.Empty();
	HideGhost();
}

void UPartView::Apply(const FJsonObject& Change)
{
	LearnShapes(Change);
	const bool bPlayer = Change.GetStringField(TEXT("is")) == TEXT("changed") && !Change.HasField(TEXT("isReplay"));
	if (!bPlayer && Effect) Effect->Stop();
	TArray<FItemCost> Cost;
	if (const TArray<TSharedPtr<FJsonValue>>* Items; Change.TryGetArrayField(TEXT("cost"), Items))
		for (const TSharedPtr<FJsonValue>& Each : *Items) Cost.Add({Each->AsObject()->GetStringField(TEXT("itemPath")), int32(Each->AsObject()->GetNumberField(TEXT("amount")))});
	TSet<FString> Types, Added, Removed;
	for (const TSharedPtr<FJsonValue>& Value : Change.GetArrayField(TEXT("added")))
	{
		Types.Add(Value->AsObject()->GetStringField(TEXT("type")));
		Added.Add(Value->AsObject()->GetStringField(TEXT("id")));
	}
	for (const TSharedPtr<FJsonValue>& Value : Change.GetArrayField(TEXT("removed")))
	{
		const FString Id = Value->AsString();
		Removed.Add(Id);
		if (bPlayer && !Added.Contains(Id)) Tell(OnDismantle, Id);
		Remove(Id);
	}
	Looks->Prepare(Types);
	// All at once, because what a part looks like can depend on what is around it.
	TMap<FString, USolidPart*> Made;
	for (const TSharedPtr<FJsonValue>& Value : Change.GetArrayField(TEXT("added")))
		if (const FJsonObject& Part = *Value->AsObject(); Shapes.Contains(Part.GetStringField(TEXT("shape"))))
			Made.Add(Part.GetStringField(TEXT("id")), Solids->Make(Part, ToTransform(Part.GetArrayField(TEXT("at")))));
	for (const TSharedPtr<FJsonValue>& Value : Change.GetArrayField(TEXT("added")))
	{
		const TSharedPtr<FJsonObject> Part = Value->AsObject();
		const FString Id = Part->GetStringField(TEXT("id"));
		const TArray<FVector>* Corners = Shapes.Find(Part->GetStringField(TEXT("shape")));
		if (!Corners) continue;
		const FTransform At = ToTransform(Part->GetArrayField(TEXT("at")));
		FShownPart Shown;
		Shown.Solid = Made.FindRef(Id);
		const bool bSolid = Shown.Solid && !Shown.Solid->bOpenDoor;
		if (bSolid)
		{
			// The pointer hits what the game's own parts are made of. The plain shape is for parts that have nothing of it.
			TArray<USolidPart*> Hit = {Shown.Solid};
			Hit.Append(Shown.Solid->Moving);
			for (USolidPart* Each : Hit)
			{
				Each->ComponentTags.Add(FName(*Id));
				Each->SetCollisionResponseToChannel(ECC_Visibility, ECR_Block);
			}
		}
		Shown.Launch = UJumpArcs::LaunchOf(*Part, At);
		const bool bDrawn = DrawPart(*Part, Shown);
		if (!bDrawn) MakePieces(*Part, nullptr, Shown, FeetIn(*Part));
		// Working out what the pointer hits takes long, so only where nothing else does.
		Shown.Shape = MakeShape(GetOwner(), *Corners, PartPaint, !bSolid, At, !bDrawn && Shown.Pieces.IsEmpty());
		Shown.Shape->ComponentTags.Add(FName(*Id));
		Parts.Add(Id, Shown);
		Doors->Add(*Part, At, *Instances, Shown.Solid);
		Pads->Add(*Part, At);
		Tubes->Add(*Part, At);
		if (bPlayer && !Removed.Contains(Id)) Tell(OnBuilt, Id, Part->GetStringField(TEXT("type")), Cost);
	}
}

void UPartView::Tell(const FOnPart& Event, const FString& Id, const FString& Type, TConstArrayView<FItemCost> Cost)
{
	const FShownPart* Shown = Event.IsBound() ? Parts.Find(Id) : nullptr;
	if (!Shown) return;
	if (Highlighted.Remove(Id)) SetHighlight(Id, nullptr);
	const UPartInstances::FPart* Shared = Instances->Find(Id);
	FPartLook Look{Id, Type, Shown->Shape->GetComponentTransform()};
	if (Shared) Look.Draws = Shared->Draws, Look.Paint = Shared->Paint;
	Look.Pieces = Shown->Pieces;
	Look.Cost = Cost;
	Event.Broadcast(Look);
}

TArray<TArray<FPartDraw>> UPartView::DrawsOf(const FJsonObject& Part)
{
	const TArray<TSharedPtr<FJsonValue>>* Pieces;
	TArray<TArray<FPartDraw>> Draws;
	if (!Part.TryGetArrayField(TEXT("pieces"), Pieces)) return Draws;
	for (const TSharedPtr<FJsonValue>& Piece : *Pieces)
	{
		// models/Build_Ladder.mLadderSegmentMesh.glb has the name of the piece in it, and the model of a whole part has none.
		const FString Name = FPaths::GetExtension(FPaths::GetBaseFilename(Piece->AsObject()->GetStringField(TEXT("model"))));
		if (Draws.Add_GetRef(Looks->DrawsOf(Part.GetStringField(TEXT("type")), Name)).IsEmpty()) return {};
	}
	const TArray<TSharedPtr<FJsonValue>>* Turn;
	if (Part.TryGetArrayField(TEXT("turn"), Turn) && Turn->Num() == 3)
		for (TArray<FPartDraw>& Piece : Draws)
			for (FPartDraw& Draw : Piece)
				if (Draw.bTurns) Draw.At = FTransform(FRotator((*Turn)[0]->AsNumber(), (*Turn)[1]->AsNumber(), (*Turn)[2]->AsNumber())) * Draw.At;
	return Draws;
}

const TArray<TSharedPtr<FJsonValue>>* UPartView::FreePlace(const FJsonObject& Piece, const FTransform& At, const USolidPart* Own) const
{
	// How far the game looks along the pipe. That it looks as wide as the pipe is a guess.
	constexpr double Reach = 147.5, Radius = 75;
	FCollisionQueryParams Except;
	Except.AddIgnoredActor(GetOwner());
	if (Own) Except.AddIgnoredComponent(Own);
	for (const TSharedPtr<FJsonValue>& Each : Piece.GetArrayField(TEXT("places")))
	{
		const FTransform Place = ToTransform(Each->AsArray()) * At;
		const FVector Along = Place.GetUnitAxis(EAxis::X) * Reach;
		if (!GetWorld()->SweepTestByChannel(Place.GetLocation() - Along, Place.GetLocation() + Along, FQuat::Identity, ECC_Pawn, FCollisionShape::MakeSphere(Radius), Except))
			return &Each->AsArray();
	}
	return nullptr;
}

bool UPartView::DrawPart(const FJsonObject& Part, FShownPart& Shown)
{
	TArray<TArray<FPartDraw>> Draws = DrawsOf(Part);
	if (Draws.IsEmpty()) return false;
	const FString Type = Part.GetStringField(TEXT("type"));
	const TArray<TSharedPtr<FJsonValue>>& Pieces = Part.GetArrayField(TEXT("pieces"));

	FString Swatch, Finish;
	Part.TryGetStringField(TEXT("swatch"), Swatch);
	Part.TryGetStringField(TEXT("finish"), Finish);
	FPartPaint Paint = Looks->PaintOf(Type, Swatch, Finish);
	const TArray<TSharedPtr<FJsonValue>>* State;
	if (Part.TryGetArrayField(TEXT("state"), State))
		for (int32 I = 0; I < State->Num() && PartStateAt + I < PartPaintCount; ++I) Paint[PartStateAt + I] = (*State)[I]->AsNumber();
	const FTransform At = ToTransform(Part.GetArrayField(TEXT("at")));
	TArray<FPartDraw> Whole;
	for (int32 I = 0; I < Pieces.Num(); ++I)
	{
		const TArray<TSharedPtr<FJsonValue>> *Bend, *Own = nullptr;
		const FJsonObject& Piece = *Pieces[I]->AsObject();
		const bool bBent = Piece.TryGetArrayField(TEXT("bend"), Bend) && Bend->Num() == 15;
		const bool bPicks = Piece.HasField(TEXT("places"));
		const TArray<TSharedPtr<FJsonValue>>* Free = bPicks ? FreePlace(Piece, At, Shown.Solid) : nullptr;
		if (bPicks && !Free) continue;
		for (FPartDraw& Draw : Draws[I])
		{
			if (!bBent)
			{
				// Transforms alone would stretch a mesh that lies on its side, like a beam's, along the wrong axis.
				if (Free || Piece.TryGetArrayField(TEXT("at"), Own)) Draw.At = FTransform(Draw.At.ToMatrixWithScale() * ToTransform(Free ? *Free : *Own).ToMatrixWithScale());
				Whole.Add(Draw);
				continue;
			}
			USplineMeshComponent* Bent = MakeBent(GetOwner(), Draw.Mesh, *Bend);
			for (int32 Slot = 0; Slot < Draw.Materials.Num(); ++Slot)
				if (Draw.Materials[Slot]) Bent->SetMaterial(Slot, Draw.Materials[Slot]);
			FPartPaint Swings = Paint;
			if (Type.Contains(TEXT("XmassLightsLine")))
			{
				// The way they swing, as long as there are pictures along the line. One for every 1.4 m is a guess after RepeatOffset in the game's material.
				const FVector Along = Bent->GetEndPosition() - Bent->GetStartPosition();
				const FVector Side = (At.InverseTransformVectorNoScale(FVector::UpVector) ^ Along).GetSafeNormal() * FMath::Max(1, Along.Size() / 140);
				for (int32 Axis = 0; Axis < 3; ++Axis) Swings[PartStateAt + Axis] = Side[Axis];
			}
			UGameModels::SetPaint(Bent, Swings);
			Bent->RegisterComponent();
			Bent->SetWorldTransform(At);
			Shown.Pieces.Add(Bent);
		}
	}
	Whole.Append(Looks->LegsOf(Type, FeetIn(Part)));
	const TSharedPtr<FJsonObject>* Sign;
	if (Part.TryGetObjectField(TEXT("sign"), Sign)) Signs->Dress(Whole, Type, **Sign);
	Signs->Label(Whole, Type, Part);
	if (!Whole.IsEmpty()) Instances->Add(Part.GetStringField(TEXT("id")), At, Whole, Paint);
	return true;
}

void UPartView::SetHidden(const FString& Id, bool bHidden)
{
	Instances->SetHidden(Id, bHidden);
	if (const FShownPart* Shown = Parts.Find(Id))
		for (UStaticMeshComponent* Piece : Shown->Pieces) Piece->SetVisibility(!bHidden);
}

void UPartView::SetBuilding(const FString& Id, bool bBuilding)
{
	Instances->SetBuilding(Id, bBuilding);
	if (const FShownPart* Shown = Parts.Find(Id))
		for (UStaticMeshComponent* Piece : Shown->Pieces) Piece->SetHiddenInGame(bBuilding);
}

bool UPartView::ShowBuilding(const TCHAR* Type, const FTransform& At, const FVector& StorageBox)
{
	static const FString Name(TEXT("The building around the blueprint")), BoxName(TEXT("The storage box on its desk")),
		BoxType(TEXT("/Game/FactoryGame/Buildable/Factory/StoragePlayer/Build_StorageBlueprint.Build_StorageBlueprint_C"));
	Instances->Remove(Name);
	Instances->Remove(BoxName);
	if (Walls) Walls->DestroyComponent();
	Walls = nullptr;
	const TArray<FPartDraw> Draws = Type ? Looks->DrawsOf(Type) : TArray<FPartDraw>();
	if (Draws.IsEmpty()) return false;
	Instances->Add(Name, At, Draws, Looks->PaintOf(Type, FString(), FString()));
	if (const TArray<FPartDraw> Box = Looks->DrawsOf(BoxType); !Box.IsEmpty()) Instances->Add(BoxName, FTransform(StorageBox) * At, Box, Looks->PaintOf(BoxType, FString(), FString()));
	FJsonObject Building;
	Building.SetStringField(TEXT("type"), Type);
	Walls = Solids->Make(Building, At);
	return true;
}

void UPartView::LearnShapes(const FJsonObject& Reply)
{
	for (const auto& [Name, Numbers] : Reply.GetObjectField(TEXT("shapes"))->Values)
	{
		const TArray<TSharedPtr<FJsonValue>>& N = Numbers->AsArray();
		TArray<FVector> Corners;
		for (int32 I = 0; I + 2 < N.Num(); I += 3) Corners.Emplace(N[I]->AsNumber(), N[I + 1]->AsNumber(), N[I + 2]->AsNumber());
		Shapes.Add(FString(*Name), MoveTemp(Corners));
	}
}

void UPartView::Remove(const FString& Id)
{
	FShownPart Shown;
	if (Parts.RemoveAndCopyValue(Id, Shown)) Destroy(Shown);
	Instances->Remove(Id);
	Pads->Remove(Id);
	Tubes->Remove(Id);
	Highlighted.Remove(Id);
}

void UPartView::Highlight(const TSet<FString>& Ids, const FLinearColor& Color)
{
	int32 Which = Highlights.IndexOfByPredicate([&Color](const FHighlight& Look) { return Look.Color == Color; });
	if (Which == INDEX_NONE)
	{
		if (Ids.IsEmpty()) return;
		Which = Highlights.AddDefaulted();
		FHighlight& Look = Highlights[Which];
		Look.Color = Color;
		Look.bReplaces = Color == Dismantle;
		if (Look.bReplaces) Look.Paint = Look.ShapePaint = MakeHologramPaint(Color, this);
		else
		{
			Look.Paint = MakeTint(Color * TintGlow, TintCover, this);
			Look.ShapePaint = MakePaint(FMath::Lerp(Plain, Color, 0.5f), this);
		}
	}
	if (Highlights[Which].bReplaces) SetHologramColor(Highlights[Which].Paint, FPlaySettings::Get().Dismantle);
	for (auto It = Highlighted.CreateIterator(); It; ++It)
	{
		if (It.Value() != Which || Ids.Contains(It.Key())) continue;
		SetHighlight(It.Key(), nullptr);
		It.RemoveCurrent();
	}
	for (const FString& Id : Ids)
	{
		const int32* Now = Highlighted.Find(Id);
		if (!Parts.Contains(Id) || (Now && *Now == Which)) continue;
		// From one color to another, the materials to go back to stay the same.
		if (Now) SetHighlight(Id, nullptr);
		SetHighlight(Id, &Highlights[Which]);
		Highlighted.Add(Id, Which);
	}
}

void UPartView::SetHighlight(const FString& Id, const FHighlight* Look)
{
	Instances->SetOver(Id, Look ? Look->Paint : nullptr, Look && Look->bReplaces);
	FShownPart& Shown = Parts[Id];
	Shown.Shape->SetMaterial(0, Look ? Look->ShapePaint : PartPaint);
	int32 Next = 0;
	for (UStaticMeshComponent* Piece : Shown.Pieces)
	{
		Piece->SetOverlayMaterial(Look && !Look->bReplaces ? Look->Paint : nullptr);
		if (Look ? !Look->bReplaces : Shown.OwnPaints.IsEmpty()) continue;
		for (int32 Slot = 0; Slot < Piece->GetNumMaterials(); ++Slot, ++Next)
		{
			if (Look) Shown.OwnPaints.Add(Piece->GetMaterial(Slot));
			Piece->SetMaterial(Slot, Look ? Look->Paint.Get() : Shown.OwnPaints[Next].Get());
		}
	}
	if (!Look) Shown.OwnPaints.Reset();
}

void UPartView::MakePieces(const FJsonObject& Part, UMaterialInterface* Paint, FShownPart& Shown, const TMap<int32, double>& Ground)
{
	const TArray<TSharedPtr<FJsonValue>>* Pieces;
	if (!Part.TryGetArrayField(TEXT("pieces"), Pieces)) return;
	TArray<TArray<FPartDraw>> Draws = DrawsOf(Part);
	if (Draws.IsEmpty())
	{
		// The plain shape is clearer than a part with holes in it.
		for (const TSharedPtr<FJsonValue>& Piece : *Pieces)
		{
			UStaticMesh* Mesh = ModelFrom(Piece->AsObject()->GetStringField(TEXT("model")));
			if (!Mesh) return;
			Draws.AddDefaulted_GetRef().AddDefaulted_GetRef().Mesh = Mesh;
		}
	}
	const FTransform PartAt = ToTransform(Part.GetArrayField(TEXT("at")));
	const auto Add = [&](UStaticMeshComponent* Model, const FTransform& At)
	{
		Model->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		if (Paint)
			for (int32 Slot = 0; Slot < Model->GetNumMaterials(); ++Slot) Model->SetMaterial(Slot, Paint);
		Model->RegisterComponent();
		Model->SetWorldTransform(At * PartAt);
		Shown.Pieces.Add(Model);
		Shown.Places.Add(At);
	};
	const auto AddStraight = [&](const FPartDraw& Draw, const FTransform& At)
	{
		UStaticMeshComponent* Model = NewObject<UStaticMeshComponent>(GetOwner());
		Model->SetStaticMesh(Draw.Mesh);
		Add(Model, At);
	};
	for (int32 I = 0; I < Pieces->Num(); ++I)
	{
		const TArray<TSharedPtr<FJsonValue>> *Bend, *Own = nullptr;
		const FJsonObject& Piece = *(*Pieces)[I]->AsObject();
		const bool bBent = Piece.TryGetArrayField(TEXT("bend"), Bend) && Bend->Num() == 15;
		for (const FPartDraw& Draw : Draws[I])
			if (bBent) Add(MakeBent(GetOwner(), Draw.Mesh, *Bend), FTransform::Identity);
			else AddStraight(Draw, Piece.TryGetArrayField(TEXT("at"), Own) ? Draw.At * ToTransform(*Own) : Draw.At);
	}
	for (const FPartDraw& Draw : Looks->LegsOf(Part.GetStringField(TEXT("type")), Ground)) AddStraight(Draw, Draw.At);
}

TMap<int32, double> UPartView::GroundUnder(const FString& Type, const FTransform& At) const
{
	TMap<int32, double> Ground;
	double Longest;
	for (const auto& [Number, Foot] : Looks->FeetOf(Type, Longest))
	{
		// Files have feet at up to 318 cm above a machine whose legs can get 300 cm long, so the game starts well above. From how high exactly is a guess.
		FVector From = Foot.GetLocation(), To = From;
		From.Z += Longest;
		To.Z = -Longest;
		FHitResult Hit;
		if (!GetWorld()->LineTraceSingleByChannel(Hit, At.TransformPosition(From), At.TransformPosition(To), ECC_Visibility) || Hit.bStartPenetrating) continue;
		if (const double Z = At.InverseTransformPosition(Hit.ImpactPoint).Z; FMath::Abs(Z) > 0.1) Ground.Add(Number, FMath::RoundToDouble(Z * 100) / 100);
	}
	return Ground;
}

TArray<TSharedPtr<FJsonValue>> UPartView::GhostFeet() const
{
	TArray<TSharedPtr<FJsonValue>> All;
	for (int32 I = 0; I < GhostGround.Num(); ++I)
	{
		if (GhostGround[I].IsEmpty()) continue;
		TArray<TSharedPtr<FJsonValue>> Feet;
		for (const auto& [Number, Z] : GhostGround[I])
			Feet.Add(MakeShared<FJsonValueArray>(TArray<TSharedPtr<FJsonValue>>{MakeShared<FJsonValueNumber>(Number), MakeShared<FJsonValueNumber>(Z)}));
		const TSharedRef<FJsonObject> Ghost = MakeShared<FJsonObject>();
		Ghost->SetArrayField(TEXT("at"), GhostPlaces[I]);
		Ghost->SetArrayField(TEXT("feet"), Feet);
		All.Add(MakeShared<FJsonValueObject>(Ghost));
	}
	return All;
}

void UPartView::ShowGhosts(const FJsonObject& Reply, bool bNew)
{
	const FString State = Reply.GetStringField(TEXT("state"));
	const FPlaySettings& Play = FPlaySettings::Get();
	SetHologramColor(GhostPaint, State == TEXT("blocked") ? Play.Blocked : State == TEXT("warning") ? Play.Overlaps : Play.Fits);

	const TArray<TSharedPtr<FJsonValue>>& Wanted = Reply.GetArrayField(TEXT("ghosts"));
	// A line without pieces keeps its name while its shape changes, but then the shape is sent again.
	const TSharedPtr<FJsonObject>& Sent = Reply.GetObjectField(TEXT("shapes"));
	FString Look;
	const auto Writer = TJsonWriterFactory<>::Create(&Look);
	Writer->WriteArrayStart();
	bool bSame = true;
	GhostGround.Reset();
	GhostPlaces.Reset();
	for (const TSharedPtr<FJsonValue>& Value : Wanted)
	{
		const TSharedPtr<FJsonObject> Part = Value->AsObject();
		const TMap<int32, double>& Ground = GhostGround.Add_GetRef(bNew ? GroundUnder(Part->GetStringField(TEXT("type")), ToTransform(Part->GetArrayField(TEXT("at")))) : FeetIn(*Part));
		GhostPlaces.Add(Part->GetArrayField(TEXT("at")));
		for (const auto& [Number, Z] : Ground) Writer->WriteValue(FString::Printf(TEXT("%d %.2f"), Number, Z));
		const FString Shape = Part->GetStringField(TEXT("shape"));
		Writer->WriteValue(Shape);
		if (const TSharedPtr<FJsonValue> Pieces = Part->TryGetField(TEXT("pieces"))) FJsonSerializer::Serialize(Pieces.ToSharedRef(), FString(), Writer, false);
		else bSame &= !Sent->HasField(Shape);
		if (const TSharedPtr<FJsonValue> Turn = Part->TryGetField(TEXT("turn"))) FJsonSerializer::Serialize(Turn.ToSharedRef(), FString(), Writer, false);
	}
	Writer->WriteArrayEnd();
	Writer->Close();

	if (!bSame || Look != GhostLook)
	{
		for (FShownPart& Shown : Ghosts) Destroy(Shown);
		Ghosts.Reset();
		GhostLook = Look;
		for (int32 I = 0; I < Wanted.Num(); ++I)
		{
			FShownPart& Shown = Ghosts.AddDefaulted_GetRef();
			MakePieces(*Wanted[I]->AsObject(), GhostPaint, Shown, GhostGround[I]);
			const TArray<FVector>* Corners = Shapes.Find(Wanted[I]->AsObject()->GetStringField(TEXT("shape")));
			if (Shown.Pieces.IsEmpty() && Corners) Shown.Shape = MakeShape(GetOwner(), *Corners, GhostPaint, false);
		}
	}
	TArray<FTransform> Launches;
	TOptional<FVector> Pad;
	for (int32 I = 0; I < Ghosts.Num(); ++I)
	{
		const TSharedPtr<FJsonObject> Part = Wanted[I]->AsObject();
		FTransform At = ToTransform(Part->GetArrayField(TEXT("at")));
		if (const TOptional<FTransform> Launch = UJumpArcs::LaunchOf(*Part, At)) Launches.Add(*Launch);
		if (UJumpArcs::Shows(Part->GetStringField(TEXT("type")))) Pad = At.GetLocation();
		// A hair larger, so that it doesn't flicker against what it touches.
		At.SetScale3D(At.GetScale3D() * 1.002);
		if (Ghosts[I].Shape) Ghosts[I].Shape->SetWorldTransform(At);
		for (int32 P = 0; P < Ghosts[I].Pieces.Num(); ++P) Ghosts[I].Pieces[P]->SetWorldTransform(Ghosts[I].Places[P] * At);
	}
	if (Pad)
		for (const auto& [Id, Shown] : Parts)
			if (Shown.Launch && FVector::Dist(Shown.Launch->GetLocation(), *Pad) < ArcReach) Launches.Add(*Shown.Launch);
	Arcs->Show(Launches, Launches.IsEmpty() ? nullptr : ModelFrom(TEXT("models/Mark_Throw.glb")), GhostPaint);
	if (Front) Front->SetVisibility(false);
	FString Id;
	Reply.TryGetStringField(TEXT("replaces"), Id);
	if (Id != Replaced) SetHidden(Replaced, false);
	Replaced = Id;
	// Each time, as an undo may have drawn it anew.
	SetHidden(Replaced, true);
	ShowTargets(Reply);
	ShowClearance(Reply);
	Marks->Show(Reply, [this](const FString& File) { return ModelFrom(File); });
}

void UPartView::ShowClearance(const FJsonObject& Reply)
{
	const TArray<TSharedPtr<FJsonValue>>* Boxes = nullptr;
	const bool bAny = FPlaySettings::Get().bShowClearance && Reply.TryGetArrayField(TEXT("clearance"), Boxes) && !Boxes->IsEmpty();
	if (!Clearance)
	{
		if (!bAny) return;
		Clearance = NewObject<UInstancedStaticMeshComponent>(GetOwner());
		Clearance->SetStaticMesh(LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube")));
		Clearance->SetMaterial(0, LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Clearance.M_Clearance")));
		Clearance->SetNumCustomDataFloats(1);
		Clearance->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		Clearance->SetCastShadow(false);
		Clearance->RegisterComponent();
	}
	Clearance->ClearInstances();
	if (!bAny) return;
	for (const TSharedPtr<FJsonValue>& Box : *Boxes)
	{
		const int32 Index = Clearance->AddInstance(ToTransform(Box->AsObject()->GetArrayField(TEXT("at"))), true);
		Clearance->SetCustomDataValue(Index, 0, Box->AsObject()->GetBoolField(TEXT("blocks")) ? 1 : 0, true);
	}
}

void UPartView::ShowTargets(const FJsonObject& Reply)
{
	const TArray<TSharedPtr<FJsonValue>>* N;
	const bool bAny = Reply.TryGetArrayField(TEXT("targets"), N) && !N->IsEmpty();
	if (!Targets && bAny)
	{
		Targets = NewObject<UInstancedStaticMeshComponent>(GetOwner());
		Targets->SetStaticMesh(LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Sphere.Sphere")));
		Targets->SetMaterial(0, MakeTint(TargetGlow, 1, this));
		Targets->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		Targets->SetCastShadow(false);
		Targets->RegisterComponent();
	}
	if (!Targets) return;
	Targets->ClearInstances();
	if (!bAny) return;
	TArray<FTransform> Places;
	for (int32 I = 0; I + 2 < N->Num(); I += 3)
		Places.Emplace(FQuat::Identity, FVector((*N)[I]->AsNumber(), (*N)[I + 1]->AsNumber(), (*N)[I + 2]->AsNumber()), FVector(TargetSize));
	Targets->AddInstances(Places, false, true);
}

void UPartView::HideGhost()
{
	for (FShownPart& Shown : Ghosts) Destroy(Shown);
	Ghosts.Reset();
	GhostGround.Reset();
	GhostPlaces.Reset();
	GhostLook.Empty();
	SetHidden(Replaced, false);
	Replaced.Empty();
	if (Targets) Targets->ClearInstances();
	if (Clearance) Clearance->ClearInstances();
	Marks->Hide();
	if (Arcs) Arcs->Show({}, nullptr, nullptr);
	if (Front) Front->SetVisibility(false);
}

void UPartView::ShowFront(const FTransform& At)
{
	// The mesh, white, and the numbers are those of the game's settings (mBlueprintDirectionMesh...). Its size is the least one there, and when it is larger isn't known.
	const FTransform InFront(FQuat::Identity, FVector(100, 0, 100), FVector(2));
	UStaticMesh* Arrow = Front ? Front->GetStaticMesh().Get() : ModelFrom(TEXT("models/Mark_Front.glb"));
	if (!Arrow) return;
	if (!Front)
	{
		Front = NewObject<UStaticMeshComponent>(GetOwner());
		Front->SetStaticMesh(Arrow);
		for (int32 Slot = 0; Slot < Front->GetNumMaterials(); ++Slot) Front->SetMaterial(Slot, MakeTint(FLinearColor::White, 1, this));
		Front->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		Front->SetCastShadow(false);
		Front->RegisterComponent();
	}
	Front->SetWorldTransform(InFront * At);
	Front->SetVisibility(true);
}

TOptional<FVector> UPartView::GetLanding() const
{
	return Arcs->Landing;
}

UStaticMesh* UPartView::ModelFor(const FString& Type)
{
	const TSharedPtr<FJsonObject>* Files;
	FString File;
	const bool bKnown = ModelFiles && ModelFiles->TryGetObjectField(Type, Files) && (*Files)->TryGetStringField(TEXT("model"), File);
	return bKnown ? ModelFrom(File) : nullptr;
}

UStaticMesh* UPartView::ModelFrom(const FString& File)
{
	if (const TObjectPtr<UStaticMesh>* Known = Models.Find(File)) return *Known;
	UStaticMesh* Mesh = LoadGlb(ModelsFolder / File, this);
	Models.Add(File, Mesh);
	return Mesh;
}

UProceduralMeshComponent* MakeShape(AActor* Owner, const TArray<FVector>& Corners, UMaterialInterface* Material, bool bCollides, const FTransform& At, bool bVisible)
{
	// The corners run counter-clockwise seen from outside, and Unreal wants them clockwise.
	TArray<int32> Triangles;
	TArray<FVector> Normals;
	for (int32 I = 0; I + 2 < Corners.Num(); I += 3)
	{
		Triangles.Append({I, I + 2, I + 1});
		const FVector Normal = ((Corners[I + 1] - Corners[I]) ^ (Corners[I + 2] - Corners[I])).GetSafeNormal();
		Normals.Append({Normal, Normal, Normal});
	}
	UProceduralMeshComponent* Shape = NewObject<UProceduralMeshComponent>(Owner);
	Shape->SetCollisionEnabled(bCollides ? ECollisionEnabled::QueryOnly : ECollisionEnabled::NoCollision);
	Shape->SetCollisionResponseToAllChannels(ECR_Block);
	Shape->CreateMeshSection(0, Corners, Triangles, Normals, {}, {}, {}, bCollides);
	Shape->SetMaterial(0, Material);
	Shape->SetVisibility(bVisible);
	Shape->SetWorldTransform(At);
	// Last, or Unreal starts over after each of the above.
	Shape->RegisterComponent();
	return Shape;
}
