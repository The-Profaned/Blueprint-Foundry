#include "BuildGunView.h"

#include "Async/ParallelFor.h"
#include "BuildHands.h"
#include "DesignTools.h"
#include "DesignerPawn.h"
#include "GameFramework/PlayerController.h"
#include "GameModels.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/FileHelper.h"
#include "PlayerMovement.h"
#include "ProceduralMeshComponent.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/MemoryReader.h"

DEFINE_LOG_CATEGORY_STATIC(LogBuildGun, Log, All);

namespace
{
constexpr int32 RigMark = 0x31524653; // SFR1
/** The game's montages end with this, and dismantling that is broken off takes longer. In seconds. */
constexpr float BlendOut = 0.2f, BlendStop = 0.5f;
/** Between the game's speeds for running and sprinting. */
constexpr float SprintsFrom = 700;
/** The light in front of the gun: how long it is, and half as wide as at its start and end. From the bounds and the older mesh in the game's files. */
constexpr float BeamLength = 25, BeamStart = 0.4f, BeamEnd = 6.2f;
constexpr int32 BeamSteps = 8;

template <typename T>
bool Take(FMemoryReader& In, TArray<T>& To, int64 Count)
{
	if (Count < 0 || Count * int64(sizeof(T)) > In.TotalSize() - In.Tell()) return false;
	To.SetNumUninitialized(Count);
	In.Serialize(To.GetData(), Count * sizeof(T));
	return !In.IsError();
}
}

UBuildGunView::UBuildGunView()
{
	PrimaryComponentTick.bCanEverTick = true;
	SetVisibleFlag(false);
}

UProceduralMeshComponent* UBuildGunView::AddMesh()
{
	UProceduralMeshComponent* Mesh = NewObject<UProceduralMeshComponent>(GetOwner());
	Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Mesh->SetCastShadow(false);
	Mesh->bReceivesDecals = false;
	Mesh->bAffectDistanceFieldLighting = false;
	Mesh->SetVisibleFlag(false);
	// Drawn smaller and closer, so that it doesn't reach into a wall in front of the player.
	Mesh->SetFirstPersonPrimitiveType(EFirstPersonPrimitiveType::FirstPerson);
	Mesh->SetupAttachment(this);
	Mesh->RegisterComponent();
	Meshes.Add(Mesh);
	return Mesh;
}

const ADesignerPawn& UBuildGunView::Pawn() const
{
	return *CastChecked<ADesignerPawn>(GetOwner());
}

void UBuildGunView::BeginPlay()
{
	Super::BeginPlay();
	// After the player has moved and the hands have read the keys.
	AddTickPrerequisiteActor(GetOwner());
	FString Folder;
	GConfig->GetString(TEXT("/Script/BlueprintDesigner.PartView"), TEXT("LooksFolder"), Folder, GGameIni);
	if (Read(Folder / TEXT("gun"))) return;
	Moves.Empty();
	for (UProceduralMeshComponent* Mesh : Meshes) Mesh->DestroyComponent();
	Meshes.Empty();
	SetComponentTickEnabled(false);
}

/** The layout is described where it is written, in the exporter. */
bool UBuildGunView::Read(const FString& Folder)
{
	FString Text;
	TSharedPtr<FJsonObject> List;
	const TSharedPtr<FJsonObject>* Rig = nullptr;
	Looks = NewObject<UGameModels>(this);
	if (!Looks->Open(Folder) || !FFileHelper::LoadFileToString(Text, *(Folder / TEXT("parts.json"))) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), List)
		|| !List->TryGetObjectField(TEXT("rig"), Rig)) return false;
	TArray<FString> Worn, Names;
	TArray<uint8> Bytes;
	(*Rig)->TryGetStringArrayField(TEXT("materials"), Worn);
	(*Rig)->TryGetStringArrayField(TEXT("moves"), Names);
	if (!FFileHelper::LoadFileToArray(Bytes, *(Folder / (*Rig)->GetStringField(TEXT("file"))))) return false;

	FMemoryReader In(Bytes);
	int32 Mark = 0, Sections = 0, Count = 0;
	In << Mark << BoneCount << Sections << Count;
	const auto Fail = [] { UE_LOG(LogBuildGun, Warning, TEXT("Can't read the build gun")); return false; };
	if (In.IsError() || Mark != RigMark || BoneCount < 1 || Count != Names.Num()) return Fail();
	const FPartPaint Paint = Looks->PaintOf(FString(), FString(), FString());
	for (int32 I = 0; I < Sections; ++I)
	{
		int32 Used = 0, Vertices = 0, Corners = 0;
		In << Used << Vertices << Corners;
		FPiece& Piece = Pieces.AddDefaulted_GetRef();
		TArray<int32> Triangles;
		if (!Take(In, Piece.Places, Vertices) || !Take(In, Piece.Normals, Vertices) || !Take(In, Piece.Tangents, Vertices) || !Take(In, Piece.Coordinates, Vertices)
			|| !Take(In, Piece.Pulls, Vertices) || !Take(In, Triangles, Corners)) return Fail();
		for (const FPull& Pull : Piece.Pulls) for (const int32 Bone : Pull.Bone) if (Bone < 0 || Bone >= BoneCount) return Fail();
		for (const int32 Corner : Triangles) if (Corner < 0 || Corner >= Vertices) return Fail();
		TArray<FVector> Places;
		TArray<FVector2D> Coordinates;
		Places.SetNumZeroed(Vertices);
		for (const FVector2f& Each : Piece.Coordinates) Coordinates.Emplace(Each);
		TMap<int32, float> Shares;
		for (const FPull& Pull : Piece.Pulls) for (int32 J = 0; J < 4; ++J) Shares.FindOrAdd(Pull.Bone[J]) += Pull.Weight[J];
		for (const auto& [Bone, Share] : Shares) if (Share > Shares.FindRef(Piece.Lead)) Piece.Lead = Bone;
		UProceduralMeshComponent* Mesh = AddMesh();
		Mesh->CreateMeshSection(0, Places, Triangles, {}, Coordinates, {}, {}, false);
		Mesh->SetMaterial(0, Looks->Material(Worn.IsValidIndex(Used) ? Worn[Used] : FString()));
		UGameModels::SetPaint(Mesh, Paint);
	}
	for (const FString& Name : Names)
	{
		FMove& Move = Moves.Add(FName(Name));
		int32 Pictures = 0;
		In << Pictures << Move.Rate;
		if (In.IsError() || Pictures < 1 || Move.Rate <= 0 || !Take(In, Move.Bones, int64(Pictures) * BoneCount)) return Fail();
	}
	if (!Moves.Contains(TEXT("idle"))) return Fail();

	TArray<FVector> Places;
	TArray<FVector2D> Coordinates;
	TArray<int32> Triangles;
	Places.SetNumZeroed(2 * (BeamSteps + 1));
	for (int32 I = 0; I <= BeamSteps; ++I)
	{
		for (const int32 Side : {0, 1}) Coordinates.Emplace(Side, float(I) / BeamSteps);
		if (I < BeamSteps) Triangles.Append({2 * I, 2 * I + 1, 2 * I + 2, 2 * I + 1, 2 * I + 3, 2 * I + 2});
	}
	UProceduralMeshComponent* Light = AddMesh();
	Light->CreateMeshSection(0, Places, Triangles, {}, Coordinates, {}, {}, false);
	UMaterialInstanceDynamic* Beam = UMaterialInstanceDynamic::Create(LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Beam.M_Beam")), this);
	// The color of the lamps on the gun.
	Beam->SetVectorParameterValue(TEXT("Tint"), FLinearColor(0, 0.755f, 1));
	Light->SetMaterial(0, Beam);
	return true;
}

void UBuildGunView::Go(FName Move, float InBlend, float InSpeed)
{
	if (!Moves.Contains(Move)) Move = TEXT("idle");
	Now = Move;
	Time = 0;
	Speed = InSpeed;
	Before = Posed;
	Blend = BlendLeft = Before.IsEmpty() ? 0 : InBlend;
}

FName UBuildGunView::AtEase() const
{
	const UCharacterMovementComponent* Movement = Pawn().GetCharacterMovement();
	const float Fast = Movement->Velocity.Size2D();
	return !Movement->IsMovingOnGround() || Fast < 10 ? TEXT("idle") : Fast < SprintsFrom ? TEXT("run") : TEXT("sprint");
}

void UBuildGunView::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* TickFunction)
{
	Super::TickComponent(DeltaTime, TickType, TickFunction);
	const FHandsState& Hands = Pawn().GetHands().Get();
	const bool bOut = Hands.Mode != EHands::Look || Pawn().GetTools().IsHolding();
	if (!bOut) return SetVisibility(false, true);
	const FName Ease = AtEase();
	if (!IsVisible())
	{
		SetVisibility(true, true);
		Posed.Empty();
		Go(TEXT("equip"), 0);
	}
	const APlayerController* Player = Pawn().GetController<APlayerController>();
	const bool bClick = Player && Player->WasInputKeyJustPressed(EKeys::LeftMouseButton) && Hands.Mode != EHands::Menu;
	const bool bPaint = Hands.Mode == EHands::Customize;
	const FMove& Move = Moves[Now];
	const float Length = (Move.Bones.Num() / BoneCount - 1) / Move.Rate;
	const bool bLoops = Now == TEXT("idle") || Now == TEXT("run") || Now == TEXT("sprint");
	Time += DeltaTime * Speed;
	// Building plays with every click, also where nothing fits, and painting at twice the speed.
	if (bClick && Hands.Mode != EHands::Dismantle && (!bPaint || !Pawn().GetHands().InReach().IsEmpty())) Go(TEXT("build"), 0, bPaint ? 2 : 1);
	else if (Now != TEXT("dismantle") && Hands.HoldProgress > 0) Go(TEXT("dismantle"), 0);
	else if (Now == TEXT("dismantle") && Hands.HoldProgress <= 0 && Time < Length - BlendOut) Go(Ease, BlendStop);
	else if (bLoops && Now != Ease) Go(Ease, BlendOut);
	else if (bLoops && Length > 0) Time = FMath::Fmod(Time, Length);
	else if (!bLoops && Time >= Length - BlendOut) Go(Ease, BlendOut);
	Pose(DeltaTime);
}

void UBuildGunView::Pose(float DeltaTime)
{
	const FMove& Move = Moves[Now];
	const int32 Last = Move.Bones.Num() / BoneCount - 1;
	const float At = FMath::Clamp(Time * Move.Rate, 0, Last);
	const int32 One = FMath::Min(FMath::FloorToInt32(At), Last), Next = FMath::Min(One + 1, Last);
	const auto Mix = [](const FBone& A, const FBone& B, float Part) { return FBone{FMath::Lerp(A.X, B.X, Part), FMath::Lerp(A.Y, B.Y, Part), FMath::Lerp(A.Z, B.Z, Part), FMath::Lerp(A.At, B.At, Part)}; };
	BlendLeft = FMath::Max(0, BlendLeft - DeltaTime);
	const float Old = Blend > 0 ? BlendLeft / Blend : 0;
	Posed.SetNum(BoneCount);
	for (int32 I = 0; I < BoneCount; ++I)
	{
		Posed[I] = Mix(Move.Bones[One * BoneCount + I], Move.Bones[Next * BoneCount + I], At - One);
		if (Old > 0) Posed[I] = Mix(Posed[I], Before[I], Old);
	}

	for (int32 I = 0; I < Pieces.Num(); ++I)
	{
		const FPiece& Piece = Pieces[I];
		const FBone& Lead = Posed[Piece.Lead];
		const FTransform Along(FRotationMatrix::MakeFromXY(FVector(Lead.X), FVector(Lead.Y)).ToQuat(), FVector(Lead.At));
		TArray<FVector> Places, Normals;
		TArray<FProcMeshTangent> Tangents;
		Places.SetNumUninitialized(Piece.Places.Num());
		Normals.SetNumUninitialized(Piece.Places.Num());
		Tangents.SetNum(Piece.Places.Num());
		ParallelFor(TEXT("BuildGun"), Piece.Places.Num(), 2048, [&](int32 V)
		{
			FBone Bone{FVector3f::ZeroVector, FVector3f::ZeroVector, FVector3f::ZeroVector, FVector3f::ZeroVector};
			for (int32 J = 0; J < 4; ++J)
				if (const float Pull = Piece.Pulls[V].Weight[J]; Pull > 0)
				{
					const FBone& Own = Posed[Piece.Pulls[V].Bone[J]];
					Bone.X += Own.X * Pull;
					Bone.Y += Own.Y * Pull;
					Bone.Z += Own.Z * Pull;
					Bone.At += Own.At * Pull;
				}
			const auto Turn = [&Bone](const FVector3f& Way) { return Bone.X * Way.X + Bone.Y * Way.Y + Bone.Z * Way.Z; };
			const FVector4f& Tangent = Piece.Tangents[V];
			Places[V] = Along.InverseTransformPosition(FVector(Turn(Piece.Places[V]) + Bone.At));
			Normals[V] = Along.InverseTransformVector(FVector(Turn(Piece.Normals[V]).GetSafeNormal()));
			Tangents[V] = FProcMeshTangent(Along.InverseTransformVector(FVector(Turn(FVector3f(Tangent)).GetSafeNormal())), Tangent.W < 0);
		});
		Meshes[I]->SetRelativeTransform(Along);
		Meshes[I]->UpdateMeshSection(0, Places, Normals, {}, {}, Tangents);
	}

	// The light turns its flat side to the eye.
	const FBone& Lamp = Posed.Last();
	TArray<FVector> Places;
	for (int32 I = 0; I <= BeamSteps; ++I)
	{
		const float Part = float(I) / BeamSteps;
		const FVector3f Middle = Lamp.At + Lamp.X * (BeamLength * Part);
		const FVector3f Side = (Lamp.X ^ Middle).GetSafeNormal() * FMath::Lerp(BeamStart, BeamEnd, Part);
		Places.Append({FVector(Middle - Side), FVector(Middle + Side)});
	}
	Meshes.Last()->UpdateMeshSection(0, Places, {}, {}, {}, {});
}
