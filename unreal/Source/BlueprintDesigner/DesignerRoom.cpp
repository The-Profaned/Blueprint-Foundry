#include "DesignerRoom.h"

#include "Components/BoxComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Daylight.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "GlbMaterial.h"
#include "Ground.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "PartView.h"
#include "ProceduralMeshComponent.h"

namespace
{
const FLinearColor Floor(0.08f, 0.09f, 0.1f), Edge(0.89f, 0.54f, 0.03f);
/** The game's designers stand on a floor this thick, and a blueprint's origin is on top of it. */
constexpr double Base = 100;
}

ADesignerRoom::ADesignerRoom()
{
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	Building = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("Building"));
	Building->SetupAttachment(RootComponent);
	Building->SetRelativeLocation(FVector(0, 0, -Base));
	Building->SetCollisionEnabled(ECollisionEnabled::NoCollision);
}

void ADesignerRoom::BeginPlay()
{
	Super::BeginPlay();
	MakeDaylight(*GetWorld());

	MakeGround(*this, -Base);
	// The player can walk on it and point at it, though nothing can be built there.
	constexpr double Far = 1000000;
	UBoxComponent* Solid = NewObject<UBoxComponent>(this, TEXT("Grass"));
	Solid->SetBoxExtent(FVector(Far, Far, 50));
	Solid->SetWorldLocation(FVector(0, 0, -Base - 50));
	Solid->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	Solid->SetCollisionResponseToAllChannels(ECR_Ignore);
	Solid->SetCollisionResponseToChannel(ECC_Pawn, ECR_Block);
	Solid->SetCollisionResponseToChannel(ECC_Visibility, ECR_Block);
	Solid->RegisterComponent();
}

void ADesignerRoom::SetSize(const FVector& Size, UPartView& Models)
{
	for (UProceduralMeshComponent* Piece : Pieces) Piece->DestroyComponent();
	Pieces.Empty();
	const double X = Size.X / 2, Y = Size.Y / 2;
	const auto Quad = [](const FVector& A, const FVector& B, const FVector& C, const FVector& D) { return TArray<FVector>{A, B, C, A, C, D}; };
	Pieces.Add(MakeShape(this, Quad({-X, -Y, 0}, {X, -Y, 0}, {X, Y, 0}, {-X, Y, 0}), MakePaint(Floor, this), true));

	// The Mk.1 is 4 tiles wide, the Mk.2 is 5 and the Mk.3 is 6.
	const int32 Tiles = FMath::RoundToInt(Size.X / 800);
	const TCHAR* Mark = Tiles == 4 ? TEXT("") : Tiles == 5 ? TEXT("_MK2") : Tiles == 6 ? TEXT("_Mk3") : nullptr;
	const bool bCube = Size.X == Size.Y && Size.X == Size.Z;
	// The open area has no designer around it, only the land at the height of its floor.
	const bool bLand = Tiles >= 100;
	if (bLand) Pieces[0]->SetMaterial(0, LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Ground.M_Ground")));
	const FString Name = FString(TEXT("Build_BlueprintDesigner")) + (Mark ? Mark : TEXT(""));
	const FString Type = TEXT("/Game/FactoryGame/Buildable/Factory/BlueprintDesigner/") + Name + TEXT(".") + Name + TEXT("_C");
	// mStorageLocation, the same for each size from the edge on.
	const bool bShown = Models.ShowBuilding(Mark && bCube ? *Type : nullptr, FTransform(FVector(0, 0, -Base)), FVector(169.8, -Y - 307.4, 166));
	UStaticMesh* Model = Mark && bCube && !bShown ? Models.ModelFor(Type) : nullptr;
	Building->SetStaticMesh(Model);
	Pieces[0]->SetVisibility(!Model && !bShown);
	// mTerminalMesh is 346.5 cm from the edge, and this is the size of its shapes with a little room. The floor under it isn't part of it.
	Computer = Model || bShown ? FBox(FVector(-330, -Y - 405, 2), FVector(325, -Y - 238, 300)) : FBox(ForceInit);
	if (Model || bShown || bLand) return;

	// Thin bars along the edges and between the 8 m tiles, so that the size of the room can be judged.
	TArray<FVector> Bars;
	const auto Bar = [&Bars, &Quad](const FVector& Min, const FVector& Max)
	{
		const FVector C[] = {{Min.X, Min.Y, Min.Z}, {Max.X, Min.Y, Min.Z}, {Max.X, Max.Y, Min.Z}, {Min.X, Max.Y, Min.Z},
			{Min.X, Min.Y, Max.Z}, {Max.X, Min.Y, Max.Z}, {Max.X, Max.Y, Max.Z}, {Min.X, Max.Y, Max.Z}};
		for (const TArray<FVector>& Side : {Quad(C[4], C[5], C[6], C[7]), Quad(C[3], C[2], C[1], C[0]), Quad(C[0], C[1], C[5], C[4]),
			Quad(C[1], C[2], C[6], C[5]), Quad(C[2], C[3], C[7], C[6]), Quad(C[3], C[0], C[4], C[7])}) Bars.Append(Side);
	};
	constexpr double Tile = 800, W = 4;
	for (double At = -X; At <= X + 1; At += Tile) Bar({At - W, -Y, -1}, {At + W, Y, 1});
	for (double At = -Y; At <= Y + 1; At += Tile) Bar({-X, At - W, -1}, {X, At + W, 1});
	for (const double SideX : {-X, X})
		for (const double SideY : {-Y, Y}) Bar({SideX - W, SideY - W, 0}, {SideX + W, SideY + W, Size.Z});
	for (const double Side : {-X, X}) Bar({Side - W, -Y, Size.Z - W}, {Side + W, Y, Size.Z + W});
	for (const double Side : {-Y, Y}) Bar({-X, Side - W, Size.Z - W}, {X, Side + W, Size.Z + W});
	Pieces.Add(MakeShape(this, Bars, MakePaint(Edge, this), false));
}
