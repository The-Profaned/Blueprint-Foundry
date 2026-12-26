#include "Ground.h"

#include "Components/InstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Materials/MaterialInterface.h"
#include "MeshDescription.h"
#include "ProceduralMeshComponent.h"
#include "StaticMeshAttributes.h"

namespace
{
/** In cm. The land is flat this far from the middle, which is as far as somebody who builds goes. */
constexpr double Flat = 30000, Far = 1200000;
constexpr int32 Rings = 90, Sides = 256;

double Hill(const FVector2D& At)
{
	const double Out = At.Size();
	if (Out <= Flat) return 0;
	// Low hills nearby, and mountains toward the horizon.
	const double Near = FMath::SmoothStep(Flat, 150000.0, Out), Away = FMath::SmoothStep(250000.0, 900000.0, Out);
	const double Low = 0.5 + 0.5 * FMath::PerlinNoise2D(At / 60000) + 0.2 * FMath::PerlinNoise2D(At / 17000 + FVector2D(3, 7));
	double High = 0, Amount = 1, Size = 260000;
	for (int32 I = 0; I < 5; I++, Amount *= 0.48, Size *= 0.49)
		High += Amount * (1 - 2 * FMath::Abs(FMath::PerlinNoise2D(At / Size + FVector2D(11.5, 4.5) * (I + 1))));
	return Near * FMath::Max(Low, 0.0) * 13000 + Away * FMath::Max(High, 0.0) * 55000;
}

UMaterialInterface* Look(const TCHAR* Name)
{
	return LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/Game/Materials/%s.%s"), Name, Name));
}

/** A square meter of grass. Each blade is bent, and gets narrower in two steps. */
UStaticMesh* MakeTuft(UObject* Outer)
{
	UStaticMesh* Tuft = NewObject<UStaticMesh>(Outer);
	FMeshDescription Description;
	FStaticMeshAttributes Attributes(Description);
	Attributes.Register();
	const TVertexAttributesRef<FVector3f> Places = Attributes.GetVertexPositions();
	const TVertexInstanceAttributesRef<FVector2f> Coordinates = Attributes.GetVertexInstanceUVs();
	const TVertexInstanceAttributesRef<FVector3f> Normals = Attributes.GetVertexInstanceNormals();
	const FPolygonGroupID Group = Description.CreatePolygonGroup();
	Attributes.GetPolygonGroupMaterialSlotNames()[Group] = TEXT("Grass");
	Tuft->GetStaticMaterials().Emplace_GetRef(Look(TEXT("M_Grass")), TEXT("Grass")).ImportedMaterialSlotName = TEXT("Grass");
	FRandomStream Random(7);
	for (int32 Blade = 0; Blade < 70; Blade++)
	{
		const FVector Root(Random.FRandRange(-60.f, 60.f), Random.FRandRange(-60.f, 60.f), 0), Lean = FRotator(0, Random.FRandRange(0.f, 360.f), 0).Vector();
		const FVector Side = FRotator(0, Random.FRandRange(0.f, 360.f), 0).Vector() * Random.FRandRange(0.7f, 1.3f);
		const double Tall = Random.FRandRange(16.f, 38.f), Bend = Random.FRandRange(4.f, 16.f);
		const float Own = Random.FRand();
		const auto Corner = [&](double Along, double Wide)
		{
			const FVertexID Vertex = Description.CreateVertex();
			Places[Vertex] = FVector3f(Root + Lean * (Bend * Along * Along) + Side * Wide + FVector(0, 0, Tall * Along));
			const FVertexInstanceID Made = Description.CreateVertexInstance(Vertex);
			Coordinates.Set(Made, 0, FVector2f(Own, Along));
			Normals[Made] = FVector3f::UpVector;
			return Made;
		};
		const FVertexInstanceID A = Corner(0, -1), B = Corner(0, 1), C = Corner(0.55, -0.7), D = Corner(0.55, 0.7), Tip = Corner(1, 0);
		Description.CreateTriangle(Group, {A, B, C});
		Description.CreateTriangle(Group, {B, D, C});
		Description.CreateTriangle(Group, {C, D, Tip});
	}
	UStaticMesh::FBuildMeshDescriptionsParams Params;
	Params.bFastBuild = true;
	Tuft->BuildFromMeshDescriptions({&Description}, Params);
	return Tuft;
}

/** Grass where somebody who builds is near enough to see blades. */
void MakeGrass(AActor& Owner, double Height)
{
	// The smallest designer covers the inner part. Under a bigger one the grass is inside its floor.
	constexpr int32 Inner = 16, Outer = 90;
	FRandomStream Random(3);
	TArray<FTransform> Places;
	for (int32 X = -Outer; X <= Outer; X++)
		for (int32 Y = -Outer; Y <= Outer; Y++)
		{
			if (FMath::Max(FMath::Abs(X), FMath::Abs(Y)) < Inner || X * X + Y * Y > Outer * Outer) continue;
			Places.Emplace(FRotator(0, Random.FRandRange(0.f, 360.f), 0), FVector(X * 100 + Random.FRandRange(-20.f, 20.f), Y * 100 + Random.FRandRange(-20.f, 20.f), Height),
				FVector(1, 1, Random.FRandRange(0.7f, 1.3f)));
		}
	UInstancedStaticMeshComponent* Grass = NewObject<UInstancedStaticMeshComponent>(&Owner);
	Grass->SetStaticMesh(MakeTuft(Grass));
	Grass->SetCastShadow(false);
	Grass->bAffectDistanceFieldLighting = false;
	Grass->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	// grass.hlsl has it shrink to nothing before that.
	Grass->SetCullDistances(3900, 3900);
	Grass->RegisterComponent();
	Grass->AddInstances(Places, false, true);
}
}

void MakeGround(AActor& Owner, double Height)
{
	TArray<FVector> Points{FVector(0, 0, Height)}, Normals{FVector::UpVector};
	TArray<FProcMeshTangent> Tangents{FProcMeshTangent(1, 0, 0)};
	TArray<int32> Triangles;
	for (int32 Ring = 0; Ring < Rings; Ring++)
	{
		const double Out = Flat * FMath::Pow(Far / Flat, double(Ring) / (Rings - 1));
		for (int32 Side = 0; Side < Sides; Side++)
		{
			FVector2D At;
			FMath::SinCos(&At.Y, &At.X, UE_DOUBLE_TWO_PI * Side / Sides);
			At *= Out;
			const double Up = Hill(At), Step = Out * 0.01;
			Points.Emplace(At.X, At.Y, Height + Up);
			Normals.Add(FVector(Up - Hill(At + FVector2D(Step, 0)), Up - Hill(At + FVector2D(0, Step)), Step).GetSafeNormal());
			Tangents.Emplace(FVector::VectorPlaneProject(FVector::ForwardVector, Normals.Last()).GetSafeNormal(), false);
			const int32 A = 1 + Ring * Sides + Side, B = 1 + Ring * Sides + (Side + 1) % Sides;
			// Unreal wants them clockwise, seen from above.
			if (Ring == 0) Triangles.Append({0, B, A});
			else Triangles.Append({A - Sides, B - Sides, A, B - Sides, B, A});
		}
	}
	// shortcut: the hills aren't solid, make them so if somebody should be able to climb them.
	UProceduralMeshComponent* Land = NewObject<UProceduralMeshComponent>(&Owner);
	Land->SetCastShadow(false);
	Land->RegisterComponent();
	Land->CreateMeshSection(0, Points, Triangles, Normals, {}, {}, Tangents, false);
	Land->SetMaterial(0, Look(TEXT("M_Ground")));
	Land->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	MakeGrass(Owner, Height);
}
