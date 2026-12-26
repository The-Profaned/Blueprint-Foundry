#include "BuildEffect.h"

#include "BuildSounds.h"
#include "Components/SplineMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "Materials/MaterialInterface.h"
#include "PartInstances.h"
#include "PartView.h"
#include "ProceduralMeshComponent.h"

namespace
{
// From the game's BuildEffect_Default, BuildEffect_Spline and BP_MaterialEffect_Dismantle.
constexpr float HoldParts = 1 / 0.75f, HoldLines = 1, LineSpeed = 2000, DismantleTime = 0.4f, SwitchAfter = 0.1f, Throw = 0.1f, ThumpAt = 0.95f;
/** How long an item is on its way, seen in a video. */
constexpr float Flight = 0.45f;

/** What the materials read, where a finished part has its paint: Begin, Sweep and Times. */
FPartPaint Numbers(const FVector& Begin, const FVector& Sweep, double Start, double Takes, double End)
{
	FPartPaint All(InPlace, 0.0f);
	const double Each[] = {Begin.X, Begin.Y, Begin.Z, Sweep.X, Sweep.Y, Sweep.Z, Start, Takes, End};
	for (int32 I = 0; I < UE_ARRAY_COUNT(Each); ++I) All[I] = Each[I];
	return All;
}

int32 CountOf(TConstArrayView<FItemCost> Cost)
{
	int32 Count = 0;
	for (const FItemCost& Each : Cost) Count += Each.Amount;
	return Count;
}

/** Those that the game's files mark with bForceLegacyBuildEffect. */
bool IsOld(const FString& Type)
{
	for (const TCHAR* Name : {TEXT("PowerLine"), TEXT("XmassLightsLine"), TEXT("RailroadTrack"), TEXT("RailroadSwitchControl"), TEXT("LandingPad"), TEXT("SpaceElevator")})
		if (Type.EndsWith(FString::Printf(TEXT(".Build_%s_C"), Name))) return true;
	return false;
}
}

UBuildEffect::UBuildEffect()
{
	PrimaryComponentTick.bCanEverTick = true;
}

void UBuildEffect::Watch(UPartView& InView, UGameModels& Looks)
{
	View = &InView;
	Building = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Build.M_Build"));
	Dismantling = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Dismantle.M_Dismantle"));
	Copies = NewObject<UPartInstances>(GetOwner());
	Copies->bCuts = true;
	Copies->RegisterComponent();
	Thrown = NewObject<UThrownItems>(GetOwner());
	Thrown->RegisterComponent();
	Thrown->Open(Looks);
	InView.OnBuilt.AddWeakLambda(this, [this](const FPartLook& Look)
	{
		if (Look.Draws.IsEmpty() && Look.Pieces.IsEmpty()) return;
		const bool bOld = IsOld(Look.Type);
		FCopy Copy = CopyOf(Look, bOld ? Dismantling : Building);
		Copy.Id = Look.Id;
		Copy.Shape = View->All()[Look.Id].Shape;
		View->SetBuilding(Look.Id, true);
		// shortcut: the game holds these for a moment more, with a small jolt.
		if (bOld)
		{
			Copy.Start = GetWorld()->GetTimeSeconds();
			Sounds.AddUnique({Copy.Start, Copy.Start + SwitchAfter, TEXT("Play_F_BuildEffect_Switch")});
			Dissolve(Copy, -FMath::Max(ThrowsFor(CountOf(Look.Cost)) * Throw, DismantleTime));
		}
		else
		{
			if (Built.IsEmpty()) Cost = Look.Cost;
			Built.Add(MoveTemp(Copy));
		}
	});
	InView.OnDismantle.AddWeakLambda(this, [this](const FPartLook& Look)
	{
		if (Look.Draws.IsEmpty() && Look.Pieces.IsEmpty()) return;
		FCopy Copy = CopyOf(Look, Dismantling);
		Dissolve(Copy, DismantleTime);
	});
}

void UBuildEffect::Stop()
{
	Thrown->Clear();
}

void UBuildEffect::Dissolve(FCopy& Copy, double Takes)
{
	const double Now = GetWorld()->GetTimeSeconds();
	Copy.End = Now + FMath::Abs(Takes);
	const FVector Low(0, 0, Copy.Box.Min.Z - 10), High(0, 0, Copy.Box.GetExtent().Z * 2.8 + 30);
	const FPartPaint Same = Numbers(Low, High, Now, Takes, Copy.End);
	for (const auto& Piece : Copy.Pieces) UGameModels::SetPaint(Piece.Get(), Same);
	Show(Copy, Same);
}

int32 UBuildEffect::ThrowsFor(int32 Items)
{
	// The game throws ten items a second at the part, and fewer, larger throws for a lot of them.
	// shortcut: seen in a video for 13, 21 and 55 items only. Where many begins, and that all of them take as long as 55, is a guess.
	return Items > 25 ? 11 : FMath::Max(Items, 1);
}

int32 UBuildEffect::ThumpFor(double Volume)
{
	// The game's ThumbRTPCCurve.
	int32 Number = 0;
	for (const double Least : {300, 800, 1200, 5000, 14500}) Number += Volume >= Least;
	return Number;
}

UBuildEffect::FCopy UBuildEffect::CopyOf(const FPartLook& Look, UMaterialInterface* Paint)
{
	FCopy Copy;
	Copy.At = Look.At;
	Copy.Draws = Look.Draws;
	for (FPartDraw& Draw : Copy.Draws)
	{
		// shortcut: holes that only a picture cuts into a surface are filled meanwhile.
		Draw.Materials.Init(Paint, Draw.Mesh->GetStaticMaterials().Num());
		Draw.Lamps.Empty();
		Copy.Box += Draw.Mesh->GetBoundingBox().TransformBy(Draw.At * Look.At);
	}
	for (UStaticMeshComponent* Piece : Look.Pieces)
	{
		UStaticMeshComponent* Same = NewObject<UStaticMeshComponent>(GetOwner(), Piece->GetClass(), NAME_None, RF_NoFlags, Piece);
		for (int32 Slot = 0; Slot < Same->GetNumMaterials(); ++Slot) Same->SetMaterial(Slot, Paint);
		Same->ShadowCacheInvalidationBehavior = EShadowCacheInvalidationBehavior::Always;
		Same->SetHiddenInGame(false);
		Copy.Pieces.Add(Same);
		Copy.Box += Piece->Bounds.GetBox();
	}
	return Copy;
}

void UBuildEffect::Rise()
{
	const double Now = GetWorld()->GetTimeSeconds();
	FBox Whole(ForceInit);
	double Longest = 0;
	bool bParts = false, bAlike = true;
	for (const FCopy& Copy : Built)
	{
		Whole += Copy.Box;
		bParts |= !Copy.Draws.IsEmpty();
		bAlike &= !Copy.Draws.IsEmpty() && !Built[0].Draws.IsEmpty() && Copy.Draws[0].Mesh == Built[0].Draws[0].Mesh;
	}
	// Parts rise from the ground. A row of the same part built in one go grows along the row.
	FVector Begin(0, 0, Whole.Min.Z), Sweep(0, 0, FMath::Max(Whole.GetSize().Z, 1.0));
	const FVector Row = Built.Last().At.GetLocation() - Built[0].At.GetLocation();
	if (bAlike && Row.Size() > 1)
	{
		const FVector Along = Row.GetUnsafeNormal();
		const double Reach = FVector::DotProduct(Whole.GetExtent(), Along.GetAbs());
		Begin = Whole.GetCenter() - Along * Reach;
		Sweep = Along * Reach * 2;
	}
	const auto Segment = [](const UStaticMeshComponent* Piece, FVector& From, FVector& Way)
	{
		const USplineMeshComponent* Bent = Cast<USplineMeshComponent>(Piece);
		if (!Bent) return false;
		From = Piece->GetComponentTransform().TransformPosition(Bent->GetStartPosition());
		Way = Piece->GetComponentTransform().TransformPosition(Bent->GetEndPosition()) - From;
		return true;
	};
	FVector From, Way;
	for (const FCopy& Copy : Built)
	{
		double Length = 0;
		for (const auto& Piece : Copy.Pieces)
			if (Segment(Piece.Get(), From, Way)) Length += Way.Size();
			else bParts = true;
		Longest = FMath::Max(Longest, Length);
	}
	const int32 Throws = ThrowsFor(CountOf(Cost));
	const double Takes = Throws * Throw;
	// Items that belong to it are on their way for as long as the first of these parts is there.
	const auto Rises = [this, Key = Built[0].Id] { return Playing.ContainsByPredicate([&Key](const FCopy& Copy) { return Copy.Id == Key; }); };
	// Each lands where the part has grown to by then. They are thrown at all of it as one, however many parts that is.
	const TArray<FString> Items = bParts ? UThrownItems::Queue(Cost, Throws) : TArray<FString>();
	const FVector Middle = Whole.GetCenter(), Up = Sweep.GetUnsafeNormal();
	bool bFlies = false;
	for (int32 I = 0; I < Items.Num(); ++I)
	{
		const double Leaves = Now + I * Throw, Grown = FVector::DotProduct(Begin - Middle, Up) + Sweep.Size() * I / Items.Num();
		bFlies |= Thrown->Throw(Items[I], Middle + Up * Grown, Leaves, Leaves + Flight, Rises);
	}
	// It rises when the first item is there.
	const double Start = Now + (bFlies ? Flight : 0);
	const double End = Start + FMath::Max(bParts ? Takes : 0, Longest / LineSpeed) + (bParts ? HoldParts : HoldLines);
	const FPartPaint Same = Numbers(Begin, Sweep, Start, Takes, End);
	Sounds.Add({Start, Now + SwitchAfter, TEXT("Play_F_BuildEffect_Switch")});
	// One for each throw. That a belt or pipe has none is a guess.
	for (int32 I = 0; bParts && I < Throws; ++I) Sounds.Add({Start, Now + I * Throw, TEXT("Play_BuildEffect_SwishComponents")});
	// The game's mThumbSoundPlayTime. That it is a share of the whole effect is a guess.
	Sounds.Add({Start, Start + (End - Start) * ThumpAt, TEXT("Play_F_BuildEffect_Rework"), double(ThumpFor(Whole.GetVolume() / 1e6))});
	Built[0].Whole = Whole;
	for (FCopy& Copy : Built)
	{
		Copy.Start = Start;
		Copy.End = End;
		double Length = 0;
		// Belts and pipes grow along their own length.
		for (const auto& Piece : Copy.Pieces)
		{
			const bool bLine = Segment(Piece.Get(), From, Way);
			UGameModels::SetPaint(Piece.Get(), bLine ? Numbers(From, Way, Start + Length / LineSpeed, Way.Size() / LineSpeed, End) : Same);
			if (!bLine) continue;
			Thrown->Trail(From, Way, Start + Length / LineSpeed, Way.Size() / LineSpeed);
			Length += Way.Size();
		}
		Copy.Grown = Start + Length / LineSpeed;
		Show(Copy, Same);
	}
	Built.Reset();
}

void UBuildEffect::Show(FCopy& Copy, const FPartPaint& Numbers)
{
	for (const auto& Piece : Copy.Pieces) Piece->RegisterComponent();
	Copy.Name = FString::FromInt(++Names);
	if (!Copy.Draws.IsEmpty()) Copies->Add(Copy.Name, Copy.At, Copy.Draws, Numbers);
	Playing.Add(MoveTemp(Copy));
}

void UBuildEffect::PlaySounds()
{
	UBuildSounds* Player = GetWorld()->GetSubsystem<UBuildSounds>();
	if (!Player) return;
	const double Now = GetWorld()->GetTimeSeconds();
	for (int32 I = 0; I < Sounds.Num();)
	{
		const FSound One = Sounds[I];
		const bool bGone = !Playing.ContainsByPredicate([&One](const FCopy& Copy) { return Copy.Start == One.Start; });
		if (!bGone && Now < One.At)
		{
			++I;
			continue;
		}
		if (!bGone) Player->Play(One.Event, One.Number);
		Sounds.RemoveAt(I);
	}
	// One loop for all belts and pipes that grow, until the last of them has. That it ends there is a guess.
	const bool bAny = Playing.ContainsByPredicate([Now](const FCopy& Copy) { return Now >= Copy.Start && Now < Copy.Grown; });
	if (bAny != bGrows) Player->Play(bAny ? TEXT("Play_BuildEffect_ConveyorLoop") : TEXT("Stop_BuildEffect_ConveyorLoop"));
	bGrows = bAny;
}

void UBuildEffect::Drop(FCopy& Copy)
{
	Copies->Remove(Copy.Name);
	for (const auto& Piece : Copy.Pieces)
		if (Piece.IsValid()) Piece->DestroyComponent();
}

void UBuildEffect::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Function)
{
	Super::TickComponent(DeltaTime, TickType, Function);
	if (!Built.IsEmpty()) Rise();
	const double Now = GetWorld()->GetTimeSeconds();
	for (int32 I = Playing.Num() - 1; I >= 0; --I)
	{
		FCopy& Copy = Playing[I];
		// A part that was changed or removed meanwhile has a new shape, or none.
		const FShownPart* Part = Copy.Id.IsEmpty() ? nullptr : View->All().Find(Copy.Id);
		const bool bGone = !Copy.Id.IsEmpty() && (!Part || Part->Shape != Copy.Shape.Get());
		if (Now < Copy.End && !bGone) continue;
		if (Part && !bGone) View->SetBuilding(Copy.Id, false);
		// The game's P_BuildingComplete_01. That it comes when the part gets its own look is a guess.
		if (!bGone && Copy.Whole.IsValid) Thrown->Burst(Copy.Whole);
		Drop(Copy);
		Playing.RemoveAtSwap(I);
	}
	PlaySounds();
}
