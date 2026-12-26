#include "PartSolids.h"

#include "Components/CapsuleComponent.h"
#include "Engine/OverlapResult.h"
#include "Engine/World.h"
#include "GameFramework/Actor.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "PhysicsEngine/BodySetup.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

namespace
{
using FNumbers = TArray<TSharedPtr<FJsonValue>>;

FVector Point(const FNumbers& N, int32 At) { return FVector(N[At]->AsNumber(), N[At + 1]->AsNumber(), N[At + 2]->AsNumber()); }

/** A place, a turn and a size, as in every list of the helper and the export. */
FMatrix Place(const FNumbers& N)
{
	return N.Num() == 10 ? FTransform(FQuat(N[3]->AsNumber(), N[4]->AsNumber(), N[5]->AsNumber(), N[6]->AsNumber()), Point(N, 0), Point(N, 7)).ToMatrixWithScale() : FMatrix::Identity;
}

void AddHull(TArray<FVector>&& Corners, UBodySetup& Into)
{
	FKConvexElem& Hull = Into.AggGeom.ConvexElems.AddDefaulted_GetRef();
	Hull.VertexData = MoveTemp(Corners);
	Hull.UpdateElemBox();
}

/** A box from its middle to three of its sides. */
void AddBox(const FMatrix& Box, UBodySetup& Into)
{
	const FVector X = Box.GetScaledAxis(EAxis::X), Y = Box.GetScaledAxis(EAxis::Y), Z = Box.GetScaledAxis(EAxis::Z);
	const double Long = X.Size(), Wide = Y.Size(), High = Z.Size();
	if (FMath::Min3(Long, Wide, High) < 0.01) return;
	// A part that is stretched at an angle leaves its boxes askew.
	if (FMath::Max3(FMath::Abs(X | Y) / (Long * Wide), FMath::Abs(X | Z) / (Long * High), FMath::Abs(Y | Z) / (Wide * High)) > 0.001)
	{
		TArray<FVector> Corners;
		for (int32 I = 0; I < 8; ++I) Corners.Add(Box.TransformPosition(FVector(I & 1 ? 1 : -1, I & 2 ? 1 : -1, I & 4 ? 1 : -1)));
		return AddHull(MoveTemp(Corners), Into);
	}
	FKBoxElem& Solid = Into.AggGeom.BoxElems.Emplace_GetRef(2 * Long, 2 * Wide, 2 * High);
	Solid.Center = Box.GetOrigin();
	Solid.Rotation = FRotationMatrix::MakeFromXY(X, Y).Rotator();
}

/** The boxes that the game puts along a belt, pipe or rail, on one bent piece of it: start, tangent, end, tangent and up. */
void AddBend(const FNumbers& Bend, const FJsonObject& Line, UBodySetup& Into, TArray<FVector>& Path)
{
	const FVector From = Point(Bend, 0), Leave = Point(Bend, 3), To = Point(Bend, 6), Arrive = Point(Bend, 9), Up = Point(Bend, 12);
	const FVector Half = Point(Line.GetArrayField(TEXT("half")), 0);
	const double Every = Line.GetNumberField(TEXT("every"));
	double Length = 0;
	constexpr int32 Steps = 8;
	for (int32 I = 0; I < Steps; ++I) Length += FVector::Dist(FMath::CubicInterp(From, Leave, To, Arrive, double(I) / Steps), FMath::CubicInterp(From, Leave, To, Arrive, double(I + 1) / Steps));
	// The game measures them along the whole line. Here they are a little closer together, so that each piece has a whole number.
	const int32 Count = FMath::Clamp(FMath::CeilToInt32(Length / Every - 0.01), 1, 1000);
	for (int32 I = 0; I < Count; ++I)
	{
		const FVector Start = FMath::CubicInterp(From, Leave, To, Arrive, double(I) / Count), End = FMath::CubicInterp(From, Leave, To, Arrive, double(I + 1) / Count);
		const FMatrix Turn = FRotationMatrix::MakeFromXZ(End - Start, Up);
		if (I == 0) Path.Add(Start);
		Path.Add(End);
		// They overlap a little, or the pointer would slip through where two of them meet.
		const FVector Size(Half.X * FVector::Dist(Start, End) / Every + 0.5, Half.Y, Half.Z);
		AddBox(FScaleMatrix(Size) * Turn * FTranslationMatrix((Start + End) / 2 + Turn.GetScaledAxis(EAxis::Z) * Line.GetNumberField(TEXT("up"))), Into);
	}
}
}

FBoxSphereBounds USolidPart::CalcBounds(const FTransform& LocalToWorld) const
{
	return Body ? FBoxSphereBounds(Body->AggGeom.CalcAABB(LocalToWorld)) : FBoxSphereBounds(LocalToWorld.GetLocation(), FVector::ZeroVector, 0);
}

FVector USolidPart::CarryAt(const FVector& Place) const
{
	const FVector At = GetComponentTransform().InverseTransformPosition(Place);
	double Nearest = TNumericLimits<double>::Max();
	FVector Way = FVector::ZeroVector;
	for (int32 I = 0; I + 1 < Path.Num(); ++I)
		// Bent pieces meet in the same point.
		if (const double Away = FMath::PointDistToSegmentSquared(At, Path[I], Path[I + 1]); Away < Nearest && !Path[I].Equals(Path[I + 1], 0.1))
		{
			Nearest = Away;
			Way = Path[I + 1] - Path[I];
		}
	return GetComponentTransform().TransformVectorNoScale(Way.GetSafeNormal()) * Speed;
}

void USolidPart::OnComponentDestroyed(bool bDestroyingHierarchy)
{
	for (ULadderZone* Ladder : Ladders) Ladder->DestroyComponent();
	for (USolidPart* Each : Moving) Each->DestroyComponent();
	Super::OnComponentDestroyed(bDestroyingHierarchy);
}

void UPartSolids::Open(const FString& Folder)
{
	FString Text;
	if (!FFileHelper::LoadFileToString(Text, *(Folder / TEXT("hits.json"))) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), List)
		|| !List->HasTypedField<EJson::Object>(TEXT("meshes")) || !List->HasTypedField<EJson::Object>(TEXT("parts")) || !List->HasTypedField<EJson::Object>(TEXT("lines"))) List.Reset();
}

void UPartSolids::Add(const FString& Mesh, const FMatrix& At, UBodySetup& Into) const
{
	const TSharedPtr<FJsonObject>* Solid;
	const FNumbers* All;
	if (!List->GetObjectField(TEXT("meshes"))->TryGetObjectField(Mesh, Solid)) return;
	if ((*Solid)->TryGetArrayField(TEXT("boxes"), All))
		for (const TSharedPtr<FJsonValue>& Box : *All) AddBox(Place(Box->AsArray()) * At, Into);
	if ((*Solid)->TryGetArrayField(TEXT("hulls"), All))
		for (const TSharedPtr<FJsonValue>& Hull : *All)
		{
			const FNumbers& N = Hull->AsArray();
			TArray<FVector> Corners;
			for (int32 I = 0; I + 2 < N.Num(); I += 3) Corners.Add(At.TransformPosition(Point(N, I)));
			AddHull(MoveTemp(Corners), Into);
		}
}

void UPartSolids::AddLadders(const FString& Name, const FTransform& At, USolidPart& Into)
{
	const TSharedPtr<FJsonObject>* All;
	const FNumbers* Zones;
	if (!List->TryGetObjectField(TEXT("ladders"), All) || !(*All)->TryGetArrayField(Name, Zones)) return;
	for (const TSharedPtr<FJsonValue>& Value : *Zones)
	{
		const FNumbers& N = Value->AsArray();
		if (N.Num() != 10) continue;
		ULadderZone* Ladder = NewObject<ULadderZone>(Holder);
		Ladder->SetBoxExtent(Point(N, 7));
		Ladder->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
		Ladder->SetCollisionResponseToAllChannels(ECR_Ignore);
		Ladder->SetCollisionResponseToChannel(ECC_Pawn, ECR_Overlap);
		Ladder->SetGenerateOverlapEvents(false);
		Ladder->SetWorldTransform(FTransform(FQuat(N[3]->AsNumber(), N[4]->AsNumber(), N[5]->AsNumber(), N[6]->AsNumber()), Point(N, 0)) * At);
		Ladder->RegisterComponent();
		Into.Ladders.Add(Ladder);
	}
}

USolidPart* UPartSolids::MakeSolid(UBodySetup* Body, const FTransform& At)
{
	if (!Holder) Holder = GetWorld()->SpawnActor<AActor>();
	USolidPart* Solid = NewObject<USolidPart>(Holder);
	Solid->Body = Body;
	Solid->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	Solid->SetCollisionResponseToAllChannels(ECR_Ignore);
	Solid->SetCollisionResponseToChannel(ECC_Pawn, ECR_Block);
	Solid->SetWorldTransform(At);
	Solid->RegisterComponent();
	return Solid;
}

USolidPart* UPartSolids::Make(const FJsonObject& Part, const FTransform& At)
{
	if (!List) return nullptr;
	const FString Type = Part.GetStringField(TEXT("type"));
	const bool bShut = Part.HasField(TEXT("solid"));
	const FNumbers* Pieces = nullptr;
	Part.TryGetArrayField(TEXT("pieces"), Pieces);
	const TSharedPtr<FJsonObject>* Line = nullptr;
	const bool bLine = List->GetObjectField(TEXT("lines"))->TryGetObjectField(Type, Line);

	// Lines are all different, and only have boxes, which are made at once.
	FString Key;
	if (!bLine)
	{
		if (Pieces)
		{
			const auto Writer = TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Key);
			FJsonSerializer::Serialize(*Pieces, Writer);
		}
		// The writer replaces what was there, so the rest comes after it.
		Key += Type + (bShut ? TEXT(" shut") : TEXT(""));
	}
	const auto NameOf = [&Type](const FJsonObject& Piece)
	{
		const FString Name = FPaths::GetExtension(FPaths::GetBaseFilename(Piece.GetStringField(TEXT("model"))));
		return Name.IsEmpty() ? Type : Type + TEXT(":") + Name;
	};
	TArray<FVector> Path;
	bool bOpenDoor = OpenDoors.Contains(Key);
	const TObjectPtr<UBodySetup>* Known = bLine ? nullptr : Bodies.Find(Key);
	UBodySetup* Body = Known ? Known->Get() : nullptr;
	const auto Finish = [](UBodySetup& Made)
	{
		Made.CollisionTraceFlag = CTF_UseSimpleAsComplex;
		Made.bGenerateMirroredCollision = false;
		// Only hulls need work before they can stop anything. The editor would look for it in what it kept from others.
		Made.bNeverNeedsCookedCollisionData = Made.AggGeom.ConvexElems.IsEmpty();
		Made.bHasCookedCollisionData = false;
		Made.CreatePhysicsMeshes();
	};
	const auto AddPiece = [&](const FString& Name, const FMatrix& Own, UBodySetup& Into)
	{
		const FNumbers* Solids;
		if (!List->GetObjectField(TEXT("parts"))->TryGetArrayField(Name, Solids)) return;
		for (const TSharedPtr<FJsonValue>& Value : *Solids)
		{
			const FJsonObject& Solid = *Value->AsObject();
			if (!bShut && Solid.HasField(TEXT("door"))) bOpenDoor = true;
			else if (!IsHalf(Solid.GetStringField(TEXT("mesh")))) Add(Solid.GetStringField(TEXT("mesh")), Place(Solid.GetArrayField(TEXT("at"))) * Own, Into);
		}
	};
	if (!Known)
	{
		Body = NewObject<UBodySetup>(this);
		if (!Pieces) AddPiece(Type, FMatrix::Identity, *Body);
		else
			for (const TSharedPtr<FJsonValue>& Value : *Pieces)
			{
				const FJsonObject& Piece = *Value->AsObject();
				const FNumbers *Own, *Bend;
				if (IsCabin(Piece)) continue;
				if (!bLine) AddPiece(NameOf(Piece), Piece.TryGetArrayField(TEXT("at"), Own) ? Place(*Own) : FMatrix::Identity, *Body);
				else if (Piece.TryGetArrayField(TEXT("bend"), Bend) && Bend->Num() == 15) AddBend(*Bend, **Line, *Body, Path);
			}
		Finish(*Body);
		if (Body->AggGeom.GetElementCount() == 0) Body = nullptr;
		if (!bLine) Bodies.Add(Key, Body);
		if (bOpenDoor) OpenDoors.Add(Key);
	}
	if (!Body) return nullptr;

	USolidPart* Solid = MakeSolid(Body, At);
	Solid->bOpenDoor = bOpenDoor;
	if (Part.TryGetNumberField(TEXT("speed"), Solid->Speed)) Solid->Path = MoveTemp(Path);
	const FNumbers* Solids;
	if (List->GetObjectField(TEXT("parts"))->TryGetArrayField(Type, Solids))
		for (const TSharedPtr<FJsonValue>& Value : *Solids)
		{
			const FString Mesh = Value->AsObject()->GetStringField(TEXT("mesh"));
			if (!IsHalf(Mesh)) continue;
			TObjectPtr<UBodySetup>& Half = Bodies.FindOrAdd(Mesh);
			if (!Half)
			{
				Half = NewObject<UBodySetup>(this);
				Add(Mesh, Place(Value->AsObject()->GetArrayField(TEXT("at"))), *Half);
				Finish(*Half);
			}
			Solid->Moving.Add(MakeSolid(Half, At));
		}
	if (!Pieces) AddLadders(Type, At, *Solid);
	else
		for (const TSharedPtr<FJsonValue>& Value : *Pieces)
		{
			const FJsonObject& Piece = *Value->AsObject();
			const FNumbers* Own;
			if (IsCabin(Piece) && Piece.TryGetArrayField(TEXT("at"), Own))
			{
				TObjectPtr<UBodySetup>& Cabin = Bodies.FindOrAdd(NameOf(Piece));
				if (!Cabin)
				{
					Cabin = NewObject<UBodySetup>(this);
					AddPiece(NameOf(Piece), FMatrix::Identity, *Cabin);
					Finish(*Cabin);
				}
				Solid->Moving.Add(MakeSolid(Cabin, FTransform(Place(*Own)) * At));
			}
			AddLadders(NameOf(Piece), Piece.TryGetArrayField(TEXT("at"), Own) ? FTransform(Place(*Own)) * At : At, *Solid);
		}
	return Solid;
}

bool UPartSolids::Trace(const UWorld& World, FHitResult& Hit, const FVector& From, const FVector& To)
{
	FCollisionQueryParams Params;
	while (World.LineTraceSingleByChannel(Hit, From, To, ECC_Visibility, Params))
	{
		if (!Hit.bStartPenetrating || !Hit.GetComponent()) return true;
		Params.AddIgnoredComponent(Hit.GetComponent());
	}
	return false;
}

FVector UPartSolids::Facing(const UWorld& World, const FHitResult& Hit, const FVector& Ahead)
{
	// On the seam between two foundations the pointer can meet the side of one, just below its top, while what lies there is level.
	FHitResult Top;
	const FVector Near = Hit.ImpactPoint - Ahead, Up(0, 0, 3);
	const bool bSeam = FMath::Abs(Hit.ImpactNormal.Z) < 0.5 && Hit.GetComponent() && Hit.GetComponent()->Bounds.GetBox().Max.Z < Near.Z + 5 && World.LineTraceSingleByChannel(Top, Near + Up, Near - Up, ECC_Visibility) && !Top.bStartPenetrating;
	return bSeam ? Top.ImpactNormal : Hit.ImpactNormal;
}

void UPartSolids::LetOut(UCapsuleComponent& Player)
{
	const FVector At = Player.GetComponentLocation();
	const FQuat Turn = Player.GetComponentQuat();
	for (UPrimitiveComponent* Around : Player.CopyArrayOfMoveIgnoreComponents())
		if (!Around->OverlapComponent(At, Turn, Player.GetCollisionShape())) Player.IgnoreComponentWhenMoving(Around, false);
	// Being this little inside something is normal, and the movement gets out of it by itself.
	constexpr float Touching = 5;
	TArray<FOverlapResult> Found;
	Player.GetWorld()->OverlapMultiByChannel(Found, At, Turn, ECC_Pawn, Player.GetCollisionShape(-Touching));
	for (const FOverlapResult& Overlap : Found)
		if (USolidPart* Around = Cast<USolidPart>(Overlap.GetComponent())) Player.IgnoreComponentWhenMoving(Around, true);
}
