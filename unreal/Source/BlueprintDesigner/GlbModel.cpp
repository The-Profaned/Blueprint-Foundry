#include "GlbModel.h"

#include "Engine/StaticMesh.h"
#include "Glb.h"
#include "GlbMaterial.h"
#include "Materials/MaterialInterface.h"
#include "Misc/FileHelper.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "StaticMeshAttributes.h"
#include "StaticMeshResources.h"

namespace
{

/** The game's x, y, z are glTF's x, z, y. */
FVector ToGame(const FVector& V) { return FVector(V.X, V.Z, V.Y); }

}

UStaticMesh* LoadGlb(const FString& Path, UObject* Outer)
{
	TArray<uint8> File;
	if (!FFileHelper::LoadFileToArray(File, *Path) || File.Num() < 28) return nullptr;
	const auto Word = [&File](int64 At) { uint32 Value; FMemory::Memcpy(&Value, File.GetData() + At, 4); return Value; };
	const int64 JsonLength = Word(12), BinaryAt = 20 + JsonLength + 8;
	if (Word(0) != 0x46546C67 || BinaryAt > File.Num()) return nullptr;
	const int64 BinaryLength = Word(BinaryAt - 8);
	if (BinaryAt + BinaryLength > File.Num()) return nullptr;

	FGlb Glb;
	const FUTF8ToTCHAR Text(reinterpret_cast<const ANSICHAR*>(File.GetData() + 20), JsonLength);
	if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(FString(Text.Length(), Text.Get())), Glb.Root) || !Glb.Root) return nullptr;
	Glb.Binary = TArrayView<const uint8>(File.GetData() + BinaryAt, BinaryLength);

	UStaticMesh* Mesh = NewObject<UStaticMesh>(Outer);
	FMeshDescription Description;
	FStaticMeshAttributes Attributes(Description);
	Attributes.Register();
	const auto Positions = Attributes.GetVertexPositions();
	const auto Normals = Attributes.GetVertexInstanceNormals();
	const auto Coordinates = Attributes.GetVertexInstanceUVs();
	const auto SlotNames = Attributes.GetPolygonGroupMaterialSlotNames();
	TMap<int32, FPolygonGroupID> Groups;

	for (int32 NodeIndex = 0; const FGlbObject Node = Glb.Item(TEXT("nodes"), NodeIndex); ++NodeIndex)
	{
		int32 MeshIndex;
		if (!Node->TryGetNumberField(TEXT("mesh"), MeshIndex)) continue;
		// glTF lists columns first, which is the order of Unreal's rows.
		FMatrix Matrix = FMatrix::Identity;
		const TArray<TSharedPtr<FJsonValue>>* Numbers;
		if (Node->TryGetArrayField(TEXT("matrix"), Numbers) && Numbers->Num() == 16)
			for (int32 I = 0; I < 16; ++I) Matrix.M[I / 4][I % 4] = (*Numbers)[I]->AsNumber();
		const FMatrix NormalMatrix = Matrix.InverseFast().GetTransposed();

		const FGlbObject Source = Glb.Item(TEXT("meshes"), MeshIndex);
		if (!Source) return nullptr;
		for (const TSharedPtr<FJsonValue>& Entry : Source->GetArrayField(TEXT("primitives")))
		{
			const FGlbObject Primitive = Entry->AsObject();
			const FGlbObject Fields = Primitive->GetObjectField(TEXT("attributes"));
			const auto Attribute = [&Fields](const TCHAR* Name) { int32 Index = -1; Fields->TryGetNumberField(Name, Index); return Index; };
			int32 IndexAccessor = -1, MaterialIndex = -1;
			Primitive->TryGetNumberField(TEXT("indices"), IndexAccessor);
			Primitive->TryGetNumberField(TEXT("material"), MaterialIndex);
			const TArray<float> P = Glb.Read<float>(Attribute(TEXT("POSITION")), 3);
			const TArray<float> N = Glb.Read<float>(Attribute(TEXT("NORMAL")), 3);
			const TArray<float> T = Glb.Read<float>(Attribute(TEXT("TEXCOORD_0")), 2);
			const TArray<uint32> Indices = Glb.Read<uint32>(IndexAccessor, 1);
			const int32 Count = P.Num() / 3;
			if (Count == 0 || N.Num() != P.Num() || T.Num() != Count * 2) return nullptr;

			if (!Groups.Contains(MaterialIndex))
			{
				const FName Slot(*FString::Printf(TEXT("Material%d"), MaterialIndex));
				const FPolygonGroupID Group = Description.CreatePolygonGroup();
				SlotNames[Group] = Slot;
				Groups.Add(MaterialIndex, Group);
				Mesh->GetStaticMaterials().Emplace_GetRef(MakeGlbMaterial(Glb, MaterialIndex, Mesh), Slot).ImportedMaterialSlotName = Slot;
			}

			TArray<FVertexID> Vertices;
			TArray<FVector> Turned;
			for (int32 I = 0; I < Count; ++I)
			{
				Vertices.Add(Description.CreateVertex());
				Positions[Vertices[I]] = FVector3f(ToGame(Matrix.TransformPosition(FVector(P[I * 3], P[I * 3 + 1], P[I * 3 + 2]))) * 100);
				Turned.Add(ToGame(NormalMatrix.TransformVector(FVector(N[I * 3], N[I * 3 + 1], N[I * 3 + 2]))).GetSafeNormal());
			}
			for (int32 I = 0; I + 2 < Indices.Num(); I += 3)
			{
				uint32 Corners[3] = {Indices[I], Indices[I + 1], Indices[I + 2]};
				if (FMath::Max3(Corners[0], Corners[1], Corners[2]) >= uint32(Count)) return nullptr;
				const FVector A(Positions[Vertices[Corners[0]]]), B(Positions[Vertices[Corners[1]]]), C(Positions[Vertices[Corners[2]]]);
				// Unreal shows the side from which the corners run clockwise.
				if (((C - A) ^ (B - A)).Dot(Turned[Corners[0]] + Turned[Corners[1]] + Turned[Corners[2]]) < 0) Swap(Corners[1], Corners[2]);
				TArray<FVertexInstanceID, TInlineAllocator<3>> Triangle;
				for (const uint32 Corner : Corners)
				{
					const FVertexInstanceID Instance = Description.CreateVertexInstance(Vertices[Corner]);
					Normals[Instance] = FVector3f(Turned[Corner]);
					Coordinates.Set(Instance, 0, FVector2f(T[Corner * 2], T[Corner * 2 + 1]));
					Triangle.Add(Instance);
				}
				Description.CreateTriangle(Groups[MaterialIndex], Triangle);
			}
		}
	}
	if (Description.Triangles().Num() == 0) return nullptr;

	UStaticMesh::FBuildMeshDescriptionsParams Params;
	// The only way that works outside the editor.
	Params.bFastBuild = true;
	Mesh->BuildFromMeshDescriptions({&Description}, Params);
	// Bent pieces are fitted to these bounds, which a fast build leaves empty.
	Mesh->GetRenderData()->LODResources[0].SourceMeshBounds = Mesh->GetBounds();
	return Mesh;
}
