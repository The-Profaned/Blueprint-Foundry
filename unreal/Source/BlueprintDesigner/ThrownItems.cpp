#include "ThrownItems.h"

#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Materials/MaterialInterface.h"
#include "MeshDescription.h"
#include "PartInstances.h"
#include "StaticMeshAttributes.h"

namespace
{
/** From the game's BP_CostEffectActor. Its curve ends this high above where the item goes, when its arc is 5 m high. */
constexpr double ItemSize = 0.6, EndsAbove = 83;
constexpr int32 FewSparks = 400, ManySparks = 1595;
/** No spark lives longer. */
constexpr double SparkTime = 2;

/** All sparks of one group, with every corner in the middle. The material takes them where they belong. */
UStaticMesh* MakeSparks(UObject* Outer, int32 Count)
{
	FMeshDescription Description;
	FStaticMeshAttributes Attributes(Description);
	Attributes.Register();
	const TVertexInstanceAttributesRef<FVector2f> Coordinates = Attributes.GetVertexInstanceUVs();
	Coordinates.SetNumChannels(2);
	// The engine throws away triangles without a size, so these have one.
	const FVertexID Corners[] = {Description.CreateVertex(), Description.CreateVertex(), Description.CreateVertex(), Description.CreateVertex()};
	const FVector2f Squares[] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
	for (int32 I = 0; I < 4; ++I) Attributes.GetVertexPositions()[Corners[I]] = FVector3f(Squares[I].X, Squares[I].Y, 0);
	const FPolygonGroupID Group = Description.CreatePolygonGroup();
	Attributes.GetPolygonGroupMaterialSlotNames()[Group] = TEXT("Sparks");
	for (int32 Number = 0; Number < Count; ++Number)
	{
		FVertexInstanceID Used[4];
		for (int32 I = 0; I < 4; ++I)
		{
			Used[I] = Description.CreateVertexInstance(Corners[I]);
			Attributes.GetVertexInstanceNormals()[Used[I]] = FVector3f::UpVector;
			Coordinates.Set(Used[I], 0, Squares[I]);
			Coordinates.Set(Used[I], 1, FVector2f(Number, 0));
		}
		Description.CreateTriangle(Group, {Used[0], Used[1], Used[2]});
		Description.CreateTriangle(Group, {Used[0], Used[2], Used[3]});
	}
	UStaticMesh* Mesh = NewObject<UStaticMesh>(Outer);
	Mesh->GetStaticMaterials().Emplace_GetRef(nullptr, TEXT("Sparks")).ImportedMaterialSlotName = TEXT("Sparks");
	// As far as they can fly, or they'd vanish when the middle is out of view.
	Mesh->SetPositiveBoundsExtension(FVector(3000));
	Mesh->SetNegativeBoundsExtension(FVector(3000));
	UStaticMesh::FBuildMeshDescriptionsParams Params;
	Params.bFastBuild = true;
	Mesh->BuildFromMeshDescriptions({&Description}, Params);
	Mesh->CalculateExtendedBounds();
	return Mesh;
}
}

UThrownItems::UThrownItems()
{
	PrimaryComponentTick.bCanEverTick = true;
}

void UThrownItems::Open(UGameModels& InLooks)
{
	Looks = &InLooks;
	Sparks = NewObject<UPartInstances>(GetOwner());
	Sparks->RegisterComponent();
	Glow = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Sparks.M_Sparks"));
	Few = MakeSparks(this, FewSparks);
	Many = MakeSparks(this, ManySparks);
}

TArray<FString> UThrownItems::Queue(TConstArrayView<FItemCost> Cost, int32 Throws)
{
	int64 All = 0, Before = 0;
	for (const FItemCost& Each : Cost) All += Each.Amount;
	TArray<FString> Items;
	for (const FItemCost& Each : Cost)
	{
		Before += Each.Amount;
		// This one's share of the throws, and all of them after the last one.
		while (Items.Num() < Throws && Items.Num() * All < Before * Throws) Items.Add(Each.Item);
	}
	return Items;
}

bool UThrownItems::Throw(const FString& Item, const FVector& Onto, double Leaves, double Lands, TFunction<bool()> For)
{
	Looks->Prepare({Item});
	FThrow One{Looks->DrawsOf(Item)};
	if (One.Draws.IsEmpty()) return false;
	One.Onto = Onto;
	One.Leaves = Leaves;
	One.Lands = Lands;
	One.For = MoveTemp(For);
	// By eye after videos, where some fly nearly straight and others in a high arc. The game's own height, 5 m, looks far higher than there.
	One.Height = FMath::FRandRange(30.0, 220.0);
	One.Axis = FMath::VRand();
	Throws.Add(MoveTemp(One));
	return true;
}

void UThrownItems::Clear()
{
	for (const FThrow& One : Throws)
		for (const auto& Shown : One.Shown)
			if (Shown.IsValid()) Shown->DestroyComponent();
	Throws.Reset();
	for (const auto& [Name, End] : Ends) Sparks->Remove(Name);
	Ends.Reset();
}

void UThrownItems::Burst(const FBox& Around)
{
	// The game's mParticleVeloCurve. That it is for this number is a guess: its highest value, 5, is also the most that the sparks' file takes for that.
	const double Times = FMath::GetMappedRangeValueClamped(FVector2D(0, 100), FVector2D(0.3, 5), Around.GetVolume() / 1e6);
	Spark(Around.GetCenter(), Around.GetExtent(), GetWorld()->GetTimeSeconds(), 1, Times);
}

void UThrownItems::Trail(const FVector& From, const FVector& Way, double Start, double Takes)
{
	Spark(From, Way, Start, 2, Takes);
}

void UThrownItems::Spark(const FVector& At, const FVector& Size, double Start, int32 Kind, double Third)
{
	const FString Name = FString::FromInt(++Names);
	FPartPaint Numbers(InPlace, 0.0f);
	const double Each[] = {At.X, At.Y, At.Z, Size.X, Size.Y, Size.Z, Start, double(Kind), Third};
	for (int32 I = 0; I < UE_ARRAY_COUNT(Each); ++I) Numbers[I] = Each[I];
	FPartDraw Draw;
	Draw.Mesh = Kind == 1 ? Many : Few;
	Draw.Materials = {Glow};
	Draw.bDims = false;
	Sparks->Add(Name, FTransform(At), {Draw}, Numbers);
	// The last ones of a part that is done come 1.1 seconds later, and live a second.
	Ends.Add(Name, Start + (Kind == 2 ? Third : 0) + SparkTime + 0.6);
}

void UThrownItems::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Function)
{
	Super::TickComponent(DeltaTime, TickType, Function);
	const double Now = GetWorld()->GetTimeSeconds();
	for (int32 I = 0; I < Throws.Num();)
	{
		FThrow& One = Throws[I];
		if (Now < One.Leaves)
		{
			++I;
			continue;
		}
		const bool bOver = !One.For();
		if (bOver || Now >= One.Lands)
		{
			if (!bOver) Spark(One.Onto, FVector::ZeroVector, Now, 0, 0);
			for (const auto& Shown : One.Shown)
				if (Shown.IsValid()) Shown->DestroyComponent();
			Throws.RemoveAt(I);
			continue;
		}
		if (One.Shown.IsEmpty())
		{
			// Out of the end of the gun, by eye.
			FVector Eye(0);
			FRotator View(0, 0, 0);
			if (const APlayerController* Player = GetWorld()->GetFirstPlayerController()) Player->GetPlayerViewPoint(Eye, View);
			One.From = Eye + View.RotateVector(FVector(170, 45, -15));
			for (const FPartDraw& Draw : One.Draws)
			{
				UStaticMeshComponent* Shown = NewObject<UStaticMeshComponent>(GetOwner());
				Shown->SetStaticMesh(Draw.Mesh);
				Shown->SetCollisionEnabled(ECollisionEnabled::NoCollision);
				Shown->bAffectDistanceFieldLighting = false;
				One.Shown.Add(Shown);
			}
		}
		// The game's curve is all but straight along the way. That the arc is a parabola, and how fast an item turns, is by eye.
		const double Part = (Now - One.Leaves) / (One.Lands - One.Leaves);
		const FVector At = FMath::Lerp(One.From, One.Onto, Part) + FVector(0, 0, One.Height * 4 * Part * (1 - Part) + EndsAbove * Part);
		const FTransform Place(FQuat(One.Axis, (Now - One.Leaves) * 2 * UE_PI), At, FVector(ItemSize));
		for (int32 Number = 0; Number < One.Shown.Num(); ++Number)
		{
			UStaticMeshComponent* Shown = One.Shown[Number].Get();
			if (!Shown) continue;
			Shown->SetWorldTransform(One.Draws[Number].At * Place);
			if (!Shown->IsRegistered()) Shown->RegisterComponent();
		}
		++I;
	}
	for (auto Each = Ends.CreateIterator(); Each; ++Each)
	{
		if (Now < Each->Value) continue;
		Sparks->Remove(Each->Key);
		Each.RemoveCurrent();
	}
}
