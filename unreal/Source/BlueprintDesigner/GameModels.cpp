#include "GameModels.h"

#include "Algo/AnyOf.h"
#include "Async/ParallelFor.h"
#include "Components/MeshComponent.h"
#include "Components/PointLightComponent.h"
#include "Components/RectLightComponent.h"
#include "Components/SpotLightComponent.h"
#include "DistanceFieldAtlas.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/Texture2DArray.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "StaticMeshResources.h"
#include "TextureResource.h"

DEFINE_LOG_CATEGORY_STATIC(LogGameModels, Log, All);

namespace
{
using FJson = TSharedPtr<FJsonObject>;

const TCHAR *const LegPiece = TEXT("mLegMesh"), *const FootPiece = TEXT("mFootMesh");

FJson Child(const FJson& Of, const FString& Name)
{
	const FJson* Found;
	return Of && Of->TryGetObjectField(Name, Found) ? *Found : nullptr;
}

double Number(const FJson& Of, const TCHAR* Group, const TCHAR* Name, double Otherwise)
{
	double Value;
	const FJson In = Child(Of, Group);
	return In && In->TryGetNumberField(Name, Value) ? Value : Otherwise;
}

bool Switch(const FJson& Of, const TCHAR* Name, bool bOtherwise)
{
	bool bValue;
	const FJson In = Child(Of, TEXT("switches"));
	return In && In->TryGetBoolField(Name, bValue) ? bValue : bOtherwise;
}

FLinearColor Color(const FJson& Of, const TCHAR* Name, const FLinearColor& Otherwise)
{
	const TArray<TSharedPtr<FJsonValue>>* N;
	if (!Of || !Of->TryGetArrayField(Name, N) || N->Num() < 3) return Otherwise;
	return FLinearColor((*N)[0]->AsNumber(), (*N)[1]->AsNumber(), (*N)[2]->AsNumber());
}

/** Walks through a file. Every read is checked, and after one too many the rest gives nothing. */
struct FBytes
{
	const TArray64<uint8>& From;
	int64 At = 0;
	bool bGood = true;

	template <typename T>
	TArrayView64<const T> Many(int64 Count)
	{
		bGood = bGood && Count >= 0 && Count <= (From.Num() - At) / int64(sizeof(T));
		if (!bGood) return {};
		const TArrayView64<const T> Found(reinterpret_cast<const T*>(From.GetData() + At), Count);
		At += Count * sizeof(T);
		return Found;
	}
	template <typename T>
	T One()
	{
		const TArrayView64<const T> Found = Many<T>(1);
		return bGood ? Found[0] : T();
	}
};

constexpr int32 MeshMark = 0x314D4653, TextureMark = 0x31544653, FieldMark = 0x31444653; // SFM1, SFT1 and SFD1

/** How far each point around a mesh is from it, as the game made it. The sky's light is dimmed with it. Null if the file isn't whole. */
FDistanceFieldVolumeData* ReadField(FBytes In)
{
	const bool bField = In.One<int32>() == FieldMark;
	TUniquePtr<FDistanceFieldVolumeData> Field = MakeUnique<FDistanceFieldVolumeData>();
	Field->LocalSpaceMeshBounds.Min = In.One<FVector3f>();
	Field->LocalSpaceMeshBounds.Max = In.One<FVector3f>();
	Field->LocalSpaceMeshBounds.IsValid = 1;
	Field->bMostlyTwoSided = In.One<int32>() != 0;
	for (FSparseDistanceFieldMip& Size : Field->Mips)
	{
		Size.IndirectionDimensions = In.One<FInt32Vector>();
		Size.NumDistanceFieldBricks = In.One<int32>();
		Size.VolumeToVirtualUVScale = In.One<FVector3f>();
		Size.VolumeToVirtualUVAdd = In.One<FVector3f>();
		Size.DistanceFieldToVolumeScaleBias = In.One<FVector2f>();
		Size.BulkOffset = In.One<uint32>();
		Size.BulkSize = In.One<uint32>();
	}
	In.Many<uint8>(In.One<int32>()); // The coarsest one, which isn't needed.
	const auto Finer = In.Many<uint8>(In.One<int32>());
	if (!bField || !In.bGood) return nullptr;
	// The packaged program can only load finer ones from its own package later on, and crashes on these.
	// So the finest one is there from the start, in place of all. For every part there is, that takes 40 MB.
	FSparseDistanceFieldMip Finest = Field->Mips[0];
	const FInt32Vector Blocks = Finest.IndirectionDimensions;
	if (Blocks.GetMin() < 1 || Blocks.GetMax() >= int32(DistanceField::MaxIndirectionDimension) || Finest.NumDistanceFieldBricks < 0) return nullptr;
	// The graphics card gets these bytes as they are.
	const int64 Needed = int64(Blocks.X) * Blocks.Y * Blocks.Z * sizeof(uint32) + int64(Finest.NumDistanceFieldBricks) * FMath::Cube(DistanceField::BrickSize);
	if (Needed != Finest.BulkSize || int64(Finest.BulkOffset) + Needed > Finer.Num()) return nullptr;
	Field->AlwaysLoadedMip.Append(Finer.GetData() + Finest.BulkOffset, Needed);
	// Without a size, Unreal doesn't ask for them.
	Finest.BulkOffset = Finest.BulkSize = 0;
	for (FSparseDistanceFieldMip& Size : Field->Mips) Size = Finest;
	return Field.Release();
}

FTransform ToPlace(const TArray<TSharedPtr<FJsonValue>>& N)
{
	const auto At = [&N](int32 I) { return N[I]->AsNumber(); };
	return FTransform(FQuat(At(3), At(4), At(5), At(6)).GetNormalized(), FVector(At(0), At(1), At(2)), FVector(At(7), At(8), At(9)));
}

/** Gives every point of a hypertube's shutters its place from the middle of the tube, for M_Shutter. The game marks the blades with red, and a mesh without colors is white. */
void AddBlades(TArray<FStaticMeshBuildVertex>& Vertices)
{
	const auto IsBlade = [](const FStaticMeshBuildVertex& V) { return V.Color.R == 255 && V.Color.G < 255; };
	FBox3f Blades(ForceInit);
	for (const FStaticMeshBuildVertex& V : Vertices) if (IsBlade(V)) Blades += V.Position;
	for (FStaticMeshBuildVertex& V : Vertices)
		if (IsBlade(V)) V.UVs[1] = FVector2f(V.Position.Y - Blades.GetCenter().Y, V.Position.Z - Blades.GetCenter().Z);
}
}

bool UGameModels::Open(const FString& InFolder)
{
	Folder = InFolder;
	FString Text;
	if (!FFileHelper::LoadFileToString(Text, *(Folder / TEXT("parts.json"))) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), List)
		|| !Child(List, TEXT("parts")) || !Child(List, TEXT("meshes")) || !Child(List, TEXT("materials")) || !Child(List, TEXT("textures"))) return false;
	// The track inside a station looks like any other, and isn't in the list because nobody builds it by itself.
	const FJson Parts = Child(List, TEXT("parts"));
	const FString Track = TEXT("/Game/FactoryGame/Buildable/Factory/Train/Track/Build_RailroadTrack");
	const FString Own = Track + TEXT("Integrated.Build_RailroadTrackIntegrated_C");
	if (const FJson Looks = Child(Parts, Track + TEXT(".Build_RailroadTrack_C")); Looks && !Parts->HasField(Own)) Parts->SetObjectField(Own, Looks);
	const auto Append = [&](const TCHAR* File, std::initializer_list<const TCHAR*> Kinds)
	{
		FJson Lists;
		if (!FFileHelper::LoadFileToString(Text, *(Folder / File)) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Lists) || !Lists) return FJson();
		for (const TCHAR* Kind : Kinds)
			if (const FJson More = Child(Lists, Kind), All = Child(List, Kind); More)
				for (const auto& [Name, Entry] : More->Values)
					if (!All->HasField(Name)) All->SetField(FString(*Name), Entry);
		return Lists;
	};
	// What parts cost looks like a part of one mesh here.
	Append(TEXT("items.json"), {TEXT("parts"), TEXT("meshes"), TEXT("materials"), TEXT("textures")});
	// The legs are a list of their own, with the meshes that only they have.
	if (const FJson Legs = Append(TEXT("legs.json"), {TEXT("meshes"), TEXT("materials"), TEXT("textures")}))
	{
		if (const FJson More = Child(Legs, TEXT("parts")))
			for (const auto& [Type, Entry] : More->Values)
			{
				const FJson Part = Child(Parts, FString(*Type)), Added = Entry->AsObject();
				if (!Part) continue;
				if (!Part->HasField(TEXT("pieces"))) Part->SetObjectField(TEXT("pieces"), MakeShared<FJsonObject>());
				for (const TCHAR* Piece : {LegPiece, FootPiece}) Child(Part, TEXT("pieces"))->SetArrayField(Piece, Added->GetArrayField(Piece));
				Part->SetObjectField(TEXT("legs"), Added);
			}
	}
	return true;
}

TMap<int32, FTransform> UGameModels::FeetOf(const FString& Type, double& Longest) const
{
	TMap<int32, FTransform> Feet;
	const FJson Legs = Child(Child(Child(List, TEXT("parts")), Type), TEXT("legs"));
	if (!Legs) return Feet;
	Longest = Legs->GetNumberField(TEXT("longest"));
	for (const auto& [Foot, At] : Legs->GetObjectField(TEXT("feet"))->Values)
	{
		const TArray<TSharedPtr<FJsonValue>>& N = At->AsArray();
		const double Wide = N[4]->AsNumber();
		Feet.Add(FCString::Atoi(*Foot), FTransform(FRotator(0, N[3]->AsNumber(), 0), FVector(N[0]->AsNumber(), N[1]->AsNumber(), N[2]->AsNumber()), FVector(Wide, Wide, 1)));
	}
	return Feet;
}

TArray<FPartDraw> UGameModels::LegsOf(const FString& Type, const TMap<int32, double>& Ground)
{
	TArray<FPartDraw> Draws;
	double Longest;
	const TMap<int32, FTransform> Feet = FeetOf(Type, Longest);
	if (Feet.IsEmpty()) return Draws;
	// The game hides them where they'd be short, but for a few parts. How short isn't in its files, so that is a guess. Below 0 they always show.
	double Shortest = 1;
	Child(Child(Child(List, TEXT("parts")), Type), TEXT("legs"))->TryGetNumberField(TEXT("shortest"), Shortest);
	if (Ground.IsEmpty() && Shortest > 0) return Draws;
	const TArray<FPartDraw> Leg = DrawsOf(Type, LegPiece), Foot = DrawsOf(Type, FootPiece);
	for (const auto& [Number, At] : Feet)
	{
		const double Floor = Ground.FindRef(Number), Drop = At.GetLocation().Z - Floor;
		if (Drop <= 0 || (Shortest >= 0 && -Floor < Shortest)) continue;
		const auto Add = [&Draws](FPartDraw Draw, const FTransform& Place) { Draw.At = Draw.At * Place; Draws.Add(MoveTemp(Draw)); };
		FTransform Stands = At;
		Stands.SetLocation(FVector(At.GetLocation().X, At.GetLocation().Y, Floor));
		for (const FPartDraw& Draw : Foot) Add(Draw, Stands);
		for (const FPartDraw& Draw : Leg)
		{
			// It hangs from its origin. That the game stretches it, and down to the ground, is a guess.
			FTransform Hangs = At;
			Hangs.SetScale3D(At.GetScale3D() * FVector(1, 1, Drop / -Draw.Mesh->GetBoundingBox().Min.Z));
			Add(Draw, Hangs);
		}
	}
	return Draws;
}

void UGameModels::Prepare(const TSet<FString>& Types)
{
	TSet<FString> Names;
	const FJson Parts = Child(List, TEXT("parts")), MeshList = Child(List, TEXT("meshes")), MaterialList = Child(List, TEXT("materials")), TextureList = Child(List, TEXT("textures"));
	const auto AddFile = [&Names](const FJson& Of)
	{
		for (const TCHAR* Field : {TEXT("file"), TEXT("field")})
			if (FString Name; Of && Of->TryGetStringField(Field, Name)) Names.Add(Name);
	};
	const auto AddMaterials = [&](const FJson& Of, const TCHAR* Field)
	{
		const TArray<TSharedPtr<FJsonValue>>* Slots;
		if (!Of || !Of->TryGetArrayField(Field, Slots)) return;
		for (const TSharedPtr<FJsonValue>& Slot : *Slots)
		{
			FString Path;
			if (!Slot->TryGetString(Path) || Materials.Contains(Path)) continue;
			if (const FJson Used = Child(Child(MaterialList, Path), TEXT("textures")))
				for (const auto& [Name, Entry] : Used->Values)
					if (!Textures.Contains(Entry->AsString())) AddFile(Child(TextureList, Entry->AsString()));
		}
	};
	for (const FString& Type : Types)
	{
		const FJson Part = Child(Parts, Type);
		if (!Part) continue;
		const TArray<TSharedPtr<FJsonValue>>* Whole;
		TArray<TSharedPtr<FJsonValue>> Draws;
		if (Part->TryGetArrayField(TEXT("draws"), Whole)) Draws = *Whole;
		if (const FJson Pieces = Child(Part, TEXT("pieces")))
			for (const auto& [Name, Piece] : Pieces->Values) Draws.Append(Piece->AsArray());
		for (const TSharedPtr<FJsonValue>& Draw : Draws)
		{
			const FString Path = Draw->AsObject()->GetStringField(TEXT("mesh"));
			const FJson Source = Child(MeshList, Path);
			if (!Meshes.Contains(Path)) AddFile(Source);
			AddMaterials(Source, TEXT("slots"));
			AddMaterials(Draw->AsObject(), TEXT("materials"));
		}
	}
	TArray<FString> Wanted = Names.Difference(TSet<FString>([this] { TArray<FString> Known; Files.GetKeys(Known); return Known; }())).Array();
	TArray<TArray64<uint8>> Read;
	Read.SetNum(Wanted.Num());
	ParallelFor(Wanted.Num(), [&](int32 I) { FFileHelper::LoadFileToArray(Read[I], *(Folder / Wanted[I])); });
	for (int32 I = 0; I < Wanted.Num(); ++I) Files.Add(Wanted[I], MoveTemp(Read[I]));
}

const TArray64<uint8>& UGameModels::File(const FString& Name)
{
	if (TArray64<uint8>* Read = Files.Find(Name)) return *Read;
	TArray64<uint8>& Read = Files.Add(Name);
	FFileHelper::LoadFileToArray(Read, *(Folder / Name));
	return Read;
}

TArray<FPartDraw> UGameModels::DrawsOf(const FString& Type, const FString& Piece)
{
	TArray<FPartDraw> Draws;
	const TArray<TSharedPtr<FJsonValue>>* Entries;
	FJson Part = Child(Child(List, TEXT("parts")), Type);
	FString Field = Piece.IsEmpty() ? FString(TEXT("draws")) : Piece;
	const TArray<TSharedPtr<FJsonValue>>* Sizes;
	if (Piece.IsNumeric() && Part && Part->TryGetArrayField(TEXT("sizes"), Sizes))
	{
		Part = Sizes->IsValidIndex(FCString::Atoi(*Piece)) ? (*Sizes)[FCString::Atoi(*Piece)]->AsObject() : nullptr;
		Field = TEXT("draws");
	}
	else if (!Piece.IsEmpty()) Part = Child(Part, TEXT("pieces"));
	if (!Part || !Part->TryGetArrayField(Field, Entries)) return Draws;
	for (const TSharedPtr<FJsonValue>& Entry : *Entries)
	{
		FPartDraw Draw;
		Draw.Mesh = Mesh(Entry->AsObject()->GetStringField(TEXT("mesh")));
		if (!Draw.Mesh) continue;
		Entry->AsObject()->TryGetBoolField(TEXT("dims"), Draw.bDims);
		Entry->AsObject()->TryGetBoolField(TEXT("turns"), Draw.bTurns);
		Draw.bFace = Entry->AsObject()->GetStringField(TEXT("mesh")).EndsWith(TEXT("/BasicShapes/Plane.Plane"));
		const TArray<TSharedPtr<FJsonValue>>*N, *Slots;
		if (Entry->AsObject()->TryGetArrayField(TEXT("at"), N) && N->Num() == 10) Draw.At = ToPlace(*N);
		if (Entry->AsObject()->TryGetArrayField(TEXT("materials"), Slots))
			for (const TSharedPtr<FJsonValue>& Slot : *Slots)
			{
				FString Path;
				Draw.Materials.Add(Slot->TryGetString(Path) ? Material(Path) : nullptr);
			}
		Draws.Add(MoveTemp(Draw));
	}
	const TArray<TSharedPtr<FJsonValue>>* Lamps;
	if (Piece.IsEmpty() && !Draws.IsEmpty() && Part->TryGetArrayField(TEXT("lamps"), Lamps)) Draws[0].Lamps = *Lamps;
	return Draws;
}

ULocalLightComponent* UGameModels::Light(AActor* Owner, const FJsonObject& Lamp, const FTransform& Here)
{
	const FString Kind = Lamp.GetStringField(TEXT("kind"));
	UClass* Class = Kind == TEXT("SpotLightComponent") ? USpotLightComponent::StaticClass() : Kind == TEXT("RectLightComponent") ? URectLightComponent::StaticClass() : UPointLightComponent::StaticClass();
	ULocalLightComponent* Light = NewObject<ULocalLightComponent>(Owner, Class);
	// The game's own settings under the engine's own names. What is left out is as the engine has it.
	for (const auto& [Name, Value] : Lamp.GetObjectField(TEXT("settings"))->Values)
		if (const FProperty* Setting = Class->FindPropertyByName(FName(*Name))) Setting->ImportText_InContainer(*Value->AsString(), Light, Light, PPF_None);
	Light->SetMobility(EComponentMobility::Movable);
	Light->RegisterComponent();
	Light->SetWorldTransform(ToPlace(Lamp.GetArrayField(TEXT("at"))) * Here);
	return Light;
}

FPartPaint UGameModels::PaintOf(const FString& Type, const FString& Swatch, const FString& Finish) const
{
	const FJson Swatches = Child(List, TEXT("swatches"));
	FString Name = Swatch;
	if (const FJson Part = Child(Child(List, TEXT("parts")), Type); Name.IsEmpty() && Part) Part->TryGetStringField(TEXT("swatch"), Name);
	const FJson Chosen = Child(Swatches, Name);
	double Id = 0, Metal = 0, Rough = 1;
	if (Chosen) Chosen->TryGetNumberField(TEXT("id"), Id);

	FJson Slot;
	const TArray<TSharedPtr<FJsonValue>>* Slots;
	if (List && List->TryGetArrayField(TEXT("slots"), Slots) && Slots->IsValidIndex(int32(Id))) Slot = (*Slots)[int32(Id)]->AsObject();
	FLinearColor Primary = Color(Slot, TEXT("primary"), FLinearColor(0.952941f, 0.301961f, 0.066667f));
	FLinearColor Secondary = Color(Slot, TEXT("secondary"), FLinearColor(0.113725f, 0.133333f, 0.262745f));

	FString FinishName = Finish;
	if (FinishName.IsEmpty() && Slot) Slot->TryGetStringField(TEXT("finish"), FinishName);
	if (FinishName.IsEmpty()) FinishName = Name;
	if (const FJson Look = Child(Swatches, FinishName))
	{
		Look->TryGetNumberField(TEXT("metallic"), Metal);
		Look->TryGetNumberField(TEXT("roughness"), Rough);
		Primary = Color(Look, TEXT("color"), Primary);
	}
	FPartPaint Numbers(InPlace, 0.0f);
	Numbers[0] = Primary.R; Numbers[1] = Primary.G; Numbers[2] = Primary.B;
	Numbers[3] = Secondary.R; Numbers[4] = Secondary.G; Numbers[5] = Secondary.B;
	Numbers[9] = Metal; Numbers[10] = Rough;
	return Numbers;
}

void UGameModels::SetPaint(UMeshComponent* Component, const FPartPaint& Numbers)
{
	for (int32 I = 0; I < Numbers.Num(); ++I) Component->SetCustomPrimitiveDataFloat(I, Numbers[I]);
}

/** The layout is described where it is written, in the exporter. The levels of detail are the game's own. */
UStaticMesh* UGameModels::Mesh(const FString& Path)
{
	if (const TObjectPtr<UStaticMesh>* Known = Meshes.Find(Path)) return *Known;
	Meshes.Add(Path, nullptr);
	const FJson Source = Child(Child(List, TEXT("meshes")), Path);
	FString Name;
	if (!Source || !Source->TryGetStringField(TEXT("file"), Name)) return nullptr;
	FBytes In{File(Name)};
	const bool bMesh = In.One<int32>() == MeshMark;
	const int32 Levels = In.One<int32>();
	if (!bMesh || Levels < 1 || Levels > MAX_STATIC_MESH_LODS)
	{
		UE_LOG(LogGameModels, Warning, TEXT("Can't read %s"), *Name);
		return nullptr;
	}
	TUniquePtr<FStaticMeshRenderData> Data = MakeUnique<FStaticMeshRenderData>();
	Data->AllocateLODResources(Levels);
	const TArray<TSharedPtr<FJsonValue>>& Slots = Source->GetArrayField(TEXT("slots"));
	for (int32 Level = 0; Level < Levels; ++Level)
	{
		FStaticMeshLODResources& Lod = Data->LODResources[Level];
		Data->ScreenSize[Level].Default = In.One<float>();
		In.One<int32>();
		const int32 Sets = FMath::Min(In.One<int32>(), int32(MAX_STATIC_TEXCOORDS)), Count = In.One<int32>(), Corners = In.One<int32>(), Sections = In.One<int32>();
		const auto Section = In.Many<int32>(int64(Sections) * 3);
		const auto Positions = In.Many<FVector3f>(Count);
		const auto Normals = In.Many<FVector3f>(Count);
		const auto Tangents = In.Many<float>(int64(Count) * 4);
		const auto Coordinates = In.Many<FVector2f>(int64(Count) * Sets);
		const auto Colors = In.Many<FColor>(Count);
		const auto Indices = In.Many<uint32>(Corners);
		if (!In.bGood || Count == 0 || Sets < 1 || Algo::AnyOf(Indices, [Count](uint32 I) { return I >= uint32(Count); }))
		{
			UE_LOG(LogGameModels, Warning, TEXT("%s ends too early"), *Name);
			return nullptr;
		}
		TArray<FStaticMeshBuildVertex> Vertices;
		Vertices.SetNumZeroed(Count);
		FBox3f Box(ForceInit);
		ParallelFor(TEXT("Vertices"), Count, 4096, [&](int32 I)
		{
			FStaticMeshBuildVertex& V = Vertices[I];
			V.Position = Positions[I];
			V.TangentZ = Normals[I];
			V.TangentX = FVector3f(Tangents[I * 4], Tangents[I * 4 + 1], Tangents[I * 4 + 2]);
			V.TangentY = (V.TangentZ ^ V.TangentX) * (Tangents[I * 4 + 3] < 0 ? -1 : 1);
			for (int32 Set = 0; Set < Sets; ++Set) V.UVs[Set] = Coordinates[int64(Set) * Count + I];
			V.Color = Colors[I];
		});
		for (const FVector3f& P : Positions) Box += P;
		const bool bBlades = Sets == 1 && Algo::AnyOf(Slots, [](const TSharedPtr<FJsonValue>& Slot) { FString Used; return Slot->TryGetString(Used) && Used.Contains(TEXT("ShutterGate")); });
		if (bBlades) AddBlades(Vertices);
		if (Level == 0) Data->Bounds = FBoxSphereBounds(FBox(Box));
		// Machines read which surface a triangle has from its coordinates, so those can't be rounded.
		Lod.VertexBuffers.StaticMeshVertexBuffer.SetUseFullPrecisionUVs(true);
		Lod.VertexBuffers.PositionVertexBuffer.Init(Vertices);
		Lod.VertexBuffers.StaticMeshVertexBuffer.Init(Vertices, bBlades ? 2 : Sets);
		Lod.VertexBuffers.ColorVertexBuffer.Init(Vertices);
		Lod.bHasColorVertexData = true;
		for (int32 I = 0; I < Sections; ++I)
		{
			const int32 First = Section[I * 3 + 1], Triangles = Section[I * 3 + 2];
			if (First < 0 || Triangles <= 0 || int64(First) + int64(Triangles) * 3 > Corners) continue;
			FStaticMeshSection& Made = Lod.Sections.AddDefaulted_GetRef();
			Made.MaterialIndex = FMath::Clamp(Section[I * 3], 0, FMath::Max(0, Slots.Num() - 1));
			Made.FirstIndex = First;
			Made.NumTriangles = Triangles;
			Made.MinVertexIndex = MAX_uint32;
			for (int32 J = First; J < First + Triangles * 3; ++J)
			{
				Made.MinVertexIndex = FMath::Min(Made.MinVertexIndex, Indices[J]);
				Made.MaxVertexIndex = FMath::Max(Made.MaxVertexIndex, Indices[J]);
			}
			Made.bCastShadow = true;
		}
		const TArray<uint32> Own(Indices.GetData(), Corners);
		Lod.IndexBuffer.SetIndices(Own, EIndexBufferStride::AutoDetect);
		Lod.DepthOnlyIndexBuffer.SetIndices(Own, EIndexBufferStride::AutoDetect);
		Lod.bHasDepthOnlyIndices = true;
		Lod.DepthOnlyNumTriangles = Corners / 3;
	}

	if (FString Field; Source->TryGetStringField(TEXT("field"), Field))
	{
		Data->LODResources[0].DistanceFieldData = ReadField(FBytes{File(Field)});
		if (!Data->LODResources[0].DistanceFieldData) UE_LOG(LogGameModels, Warning, TEXT("Can't read %s"), *Field);
		Files.Remove(Field);
	}

	UStaticMesh* Made = NewObject<UStaticMesh>(this, MakeUniqueObjectName(this, UStaticMesh::StaticClass(), FName(FPaths::GetExtension(Path))));
	Made->NeverStream = true;
	Made->bDoFastBuild = true;
	for (int32 I = 0; I < Slots.Num(); ++I)
	{
		FString Used;
		const FName Slot(*FString::Printf(TEXT("Slot%d"), I));
		// The constructor takes this name only in the editor.
		Made->GetStaticMaterials().Emplace_GetRef(Slots[I]->TryGetString(Used) ? Material(Used) : nullptr, Slot).ImportedMaterialSlotName = Slot;
	}
	const FBoxSphereBounds Bounds = Data->Bounds;
	// Bent pieces are fitted to these.
	for (FStaticMeshLODResources& Lod : Data->LODResources) Lod.SourceMeshBounds = Bounds;
	Made->SetRenderData(MoveTemp(Data));
#if WITH_EDITOR
	const TArray<FPerPlatformFloat> Steps(Made->GetRenderData()->ScreenSize, MAX_STATIC_MESH_LODS);
	// The editor takes the materials from here when it makes the resources, and by default from the order of the sections.
	for (int32 Level = 0; Level < Levels; ++Level)
		for (int32 I = 0; I < Made->GetRenderData()->LODResources[Level].Sections.Num(); ++I)
		{
			FMeshSectionInfo Info;
			Info.MaterialIndex = Made->GetRenderData()->LODResources[Level].Sections[I].MaterialIndex;
			Made->GetSectionInfoMap().Set(Level, I, Info);
		}
#endif
	Made->InitResources();
#if WITH_EDITOR
	// It also made up its own sizes for when to switch to simpler copies, which are far too soon.
	for (int32 Level = 0; Level < MAX_STATIC_MESH_LODS; ++Level) Made->GetRenderData()->ScreenSize[Level] = Steps[Level];
#endif
	Made->GetRenderData()->Bounds = Bounds;
	Made->CalculateExtendedBounds();
	Made->CreateBodySetup();
	Files.Remove(Name);
	return Meshes[Path] = Made;
}

/** Hands the game's compressed pictures to the graphics card as they are, with every smaller copy. */
void UGameModels::AddTextures(const FJsonObject& More)
{
	if (const FJson Known = Child(List, TEXT("textures"))) Known->Values.Append(More.Values);
}

UTexture* UGameModels::Texture(const FString& Path)
{
	if (const TObjectPtr<UTexture>* Known = Textures.Find(Path)) return *Known;
	Textures.Add(Path, nullptr);
	const FJson Source = Child(Child(List, TEXT("textures")), Path);
	FString Name;
	if (!Source || !Source->TryGetStringField(TEXT("file"), Name)) return nullptr;
	const FString Kind = Source->GetStringField(TEXT("kind"));
	const int64 Format = UTexture::GetPixelFormatEnum()->GetValueByNameString(Source->GetStringField(TEXT("format")));
	// A cube map is read as its six sides, so that a shader can look into it from the front.
	const bool bCube = Kind == TEXT("TextureCube"), bArray = bCube || Kind == TEXT("Texture2DArray");
	FBytes In{File(Name)};
	const bool bTexture = In.One<int32>() == TextureMark;
	const int32 Copies = In.One<int32>();
	if (!bTexture || Copies < 1 || Copies > MAX_TEXTURE_MIP_COUNT || Format == INDEX_NONE || (!bArray && Kind != TEXT("Texture2D"))) return nullptr;

	FTexturePlatformData* Data = new FTexturePlatformData();
	Data->PixelFormat = EPixelFormat(Format);
	for (int32 Copy = 0; Copy < Copies; ++Copy)
	{
		const int32 Width = In.One<int32>(), Height = In.One<int32>(), Slices = In.One<int32>() * (bCube ? 6 : 1), Length = In.One<int32>();
		const auto Bytes = In.Many<uint8>(Length);
		if (!In.bGood || Width < 1 || Height < 1 || Slices < 1) { delete Data; return nullptr; }
		if (Copy == 0)
		{
			Data->SizeX = Width;
			Data->SizeY = Height;
			Data->SetNumSlices(bArray ? Slices : 1);
		}
		FTexture2DMipMap* Mip = new FTexture2DMipMap(Width, Height, bArray ? Slices : 1);
		Data->Mips.Add(Mip);
		Mip->BulkData.Lock(LOCK_READ_WRITE);
		FMemory::Memcpy(Mip->BulkData.Realloc(Length), Bytes.GetData(), Length);
		Mip->BulkData.Unlock();
	}
	const auto Way = [&Source](const TCHAR* Field)
	{
		const FString Value = Source->GetStringField(Field);
		return Value == TEXT("TA_Mirror") ? TA_Mirror : Value == TEXT("TA_Clamp") ? TA_Clamp : TA_Wrap;
	};
	UTexture* Made;
	if (bArray)
	{
		UTexture2DArray* Array = NewObject<UTexture2DArray>(this);
		Array->SetPlatformData(Data);
		Array->AddressX = Way(TEXT("x"));
		Array->AddressY = Way(TEXT("y"));
		Made = Array;
	}
	else
	{
		UTexture2D* Flat = NewObject<UTexture2D>(this);
		Flat->SetPlatformData(Data);
		Flat->AddressX = Way(TEXT("x"));
		Flat->AddressY = Way(TEXT("y"));
		Made = Flat;
	}
	Made->SRGB = Source->GetBoolField(TEXT("srgb"));
	Made->Filter = Source->GetStringField(TEXT("filter")) == TEXT("TF_Nearest") ? TF_Nearest : TF_Default;
	Made->LODGroup = TEXTUREGROUP_World;
	Made->NeverStream = true;
	Made->UpdateResource();
	Files.Remove(Name);
	return Textures[Path] = Made;
}

/** Chooses a master in Content/Materials by the game's own, and gives it the same textures and numbers. */
UMaterialInterface* UGameModels::Material(const FString& Path)
{
	if (const TObjectPtr<UMaterialInterface>* Known = Materials.Find(Path)) return *Known;
	Materials.Add(Path, nullptr);
	const FJson Source = Child(Child(List, TEXT("materials")), Path);
	if (!Source) return nullptr;
	const TArray<TSharedPtr<FJsonValue>>& Chain = Source->GetArrayField(TEXT("chain"));
	const FString Family = FPaths::GetExtension(Chain.Last()->AsString());
	const FString Blend = Source->GetStringField(TEXT("blend"));
	const bool bMachine = Family == TEXT("MM_Factory_Array"), bTwoSided = Source->GetBoolField(TEXT("twoSided"));
	const bool bBelt = Family.StartsWith(TEXT("MM_ConveyorBelt"));
	// The central depot's rift is a stack of moving layers in the game, and here one of the same color.
	const bool bRift = Family.Contains(TEXT("Mercer")) || Family.Contains(TEXT("GlowPlane"));
	const bool bGlass = Blend != TEXT("BLEND_Opaque") && (bRift || Family.Contains(TEXT("Glass")) || Family == TEXT("MM_HyperTube") || Family == TEXT("LandingPad_Goo"));
	const bool bPainted = Switch(Source, TEXT("CanBePainted"), Family.StartsWith(TEXT("MM_FactoryBaked")) || Family.StartsWith(TEXT("MMU_Pump")) || Family == TEXT("MMU_WaterPump") || Family == TEXT("MM_RotatingAssetBaked") || Family == TEXT("MM_BakedStencil_01") || Family == TEXT("MM_ConveyorBelt"));
	const double Coat = Number(Source, TEXT("numbers"), TEXT("ClearCoatIntensity"), 0);

	const double Spin = Number(Source, TEXT("numbers"), TEXT("Rotation Speed"), 0), Flutter = Number(Source, TEXT("numbers"), TEXT("Max Tarp Wind Offset"), 0), Swing = Number(Source, TEXT("numbers"), TEXT("SwingIntensity"), 0);

	const bool bDoor = Family == TEXT("MM_VtxAnim_Door"), bShutter = Family == TEXT("MM_ShutterGate"), bRoller = Family == TEXT("MMU_GarageDoorAnimation"), bJunction = Switch(Source, TEXT("isHypertube Juntion"), false);
	const bool bArrow = Family == TEXT("MM_FactoryBaked_Signal") && Switch(Source, TEXT("bIsSwitch"), false);
	// The shop's sign and its walls share a material.
	const bool bPoster = Family == TEXT("MM_RotatingAssetBaked") && Path.Contains(TEXT("ResourceSinkShop"));
	const TCHAR* Master = bMachine ? TEXT("M_Machine")
		: Source->GetStringField(TEXT("domain")) == TEXT("MD_DeferredDecal") ? TEXT("M_Bumps")
		: Family.Contains(TEXT("InputFog")) ? TEXT("M_Fog")
		: bGlass ? bTwoSided ? TEXT("M_Glass") : TEXT("M_GlassOneSided")
		: Family == TEXT("MM_ConveyorBelt_Power") ? TEXT("M_Strip")
		: Family == TEXT("MM_ThroughputDisplayLaser") ? TEXT("M_Rays")
		: Family == TEXT("MM_PriorityLights") ? TEXT("M_Levels")
		: Family == TEXT("MM_ConveyorBelt") ? TEXT("M_BakedBelt")
		: bDoor ? TEXT("M_Door")
		: bArrow ? TEXT("M_Arrow")
		// shortcut: a junction's shutters stay shut, the game opens them only for someone inside.
		: bShutter && !bJunction ? TEXT("M_Shutter")
		: bRoller || Family == TEXT("MMU_BigDoorAnimation") ? TEXT("M_Gate")
		: Family == TEXT("MMU_ValveWindow") ? TEXT("M_Gauge")
		: Family == TEXT("MM_MAMScreens") ? TEXT("M_Research")
		: Swing > 0 ? TEXT("M_Lights")
		: bPoster ? TEXT("M_Poster")
		: Family == TEXT("MMU_WorkB_Furnace") ? TEXT("M_Furnace")
		: Family == TEXT("MM_PowerStorage_Indicator") ? TEXT("M_Charge")
		: Family == TEXT("MMU_ConverterEffect") ? TEXT("M_Hexagons")
		: Family == TEXT("ProgrammableSplitter_Monitor") ? TEXT("M_Splitter")
		: Flutter > 0 ? TEXT("M_BakedMaskedMoving")
		: Spin != 0 ? TEXT("M_BakedMoving")
		: !bBelt && (Blend == TEXT("BLEND_Masked") || bTwoSided) ? TEXT("M_BakedMasked")
		: Switch(Source, TEXT("isTilableBeam"), false) ? TEXT("M_BakedBeam")
		: Coat > 0 ? TEXT("M_BakedCoat")
		: TEXT("M_Baked");
	UMaterialInterface* Parent = LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/Game/Materials/%s.%s"), Master, Master));
	if (!Parent) return nullptr;
	UMaterialInstanceDynamic* Made = UMaterialInstanceDynamic::Create(Parent, this);

	// Textures have a name in most masters. The rest only list them, and there the end of the texture's own name tells what it is.
	TArray<TPair<FString, FString>> Pictures;
	if (const FJson Named = Child(Source, TEXT("textures")))
		for (const auto& [Name, Value] : Named->Values) Pictures.Emplace(FString(*Name), Value->AsString());
	const TArray<TSharedPtr<FJsonValue>>* Fixed;
	if (Source->TryGetArrayField(TEXT("fixed"), Fixed))
		for (const TSharedPtr<FJsonValue>& Value : *Fixed)
			if (FString Used; Value->TryGetString(Used)) Pictures.Emplace(FPaths::GetExtension(Used), Used);
	const auto Picture = [&](const TCHAR* Name, std::initializer_list<const TCHAR*> Names, std::initializer_list<const TCHAR*> Endings)
	{
		const FString* Found = nullptr;
		for (const TCHAR* Each : Names)
			for (const auto& [Key, Value] : Pictures) if (!Found && Key == Each) Found = &Value;
		for (const TCHAR* Each : Endings)
			for (const auto& [Key, Value] : Pictures) if (!Found && FPaths::GetExtension(Value).EndsWith(Each)) Found = &Value;
		UTexture* Used = Found ? Texture(*Found) : nullptr;
		if (Used) Made->SetTextureParameterValue(Name, Used);
		return Used != nullptr;
	};
	const auto Set = [Made](const TCHAR* Name, double Value) { Made->SetScalarParameterValue(Name, Value); };
	const auto Get = [&Source](const TCHAR* Name, double Otherwise) { return Number(Source, TEXT("numbers"), Name, Otherwise); };
	const auto Tint = [&](const TCHAR* Name, const TCHAR* From, const FLinearColor& Otherwise)
	{
		Made->SetVectorParameterValue(Name, Color(Child(Source, TEXT("colors")), From, Otherwise));
	};
	if (bGlass)
	{
		Picture(TEXT("Masks"), {TEXT("Grunge_01")}, {TEXT("Grunge_01")});
		// The landing pad's jelly is nearly solid, so unlike glass it scatters light. How much is by eye.
		// The game shows it only while the pad works.
		const bool bJelly = Family == TEXT("LandingPad_Goo");
		const TCHAR* Named = bJelly ? TEXT("ShallowWater") : Family == TEXT("MM_GlassWater") ? TEXT("ColorB") : TEXT("GlassColor");
		Made->SetVectorParameterValue(TEXT("Tint"), Color(Child(Source, TEXT("colors")), Named, bRift ? FLinearColor(0.46f, 0.14f, 0.66f) : FLinearColor::White) * (bJelly ? 1.5f : 1));
		Set(TEXT("NeedsPower"), bJelly ? 1 : 0);
		Set(TEXT("DirtScale"), Get(TEXT("Dirt Scale"), 1));
		Set(TEXT("RoughPower"), Get(TEXT("RoughPow"), 6));
		Set(TEXT("RoughAmount"), Get(TEXT("Roughness"), 2));
		if (Family == TEXT("MM_HyperTube") && Picture(TEXT("Bumps"), {TEXT("Noize_Wave_N")}, {}))
		{
			Set(TEXT("Waves"), Get(TEXT("Normal Waveiness"), 0));
			Set(TEXT("Metal"), 1);
		}
		// shortcut: the reactor's water ripples in the game, and stands still here.
		const bool bWater = Family == TEXT("MM_GlassWater");
		if (bWater && Picture(TEXT("Bumps"), {TEXT("Perlin_Medium_Nor")}, {})) Set(TEXT("Waves"), Get(TEXT("Small_WaveSize"), 0.4));
		Made->SetVectorParameterValue(TEXT("OpacityRange"), FLinearColor(Get(TEXT("MinOpacity"), bJelly ? 0.95 : bWater ? Get(TEXT("Depth_Opacity"), 0.65) : 0.2),
			Get(TEXT("MaxOpacity"), bJelly ? 0.97 : bWater ? Get(TEXT("fade"), 0.95) : 0.4), 0));
		return Materials[Path] = Made;
	}
	Picture(TEXT("Bumps"), {bMachine ? TEXT("TX2D_FactoryBase_N") : TEXT("Normal")}, {TEXT("_N"), TEXT("_Nor"), TEXT("_Normal")});
	// An iron plate is all one color, and has a picture to test with where others have theirs.
	const bool bPlain = Switch(Source, TEXT("bUseSimpleAlbedo"), false);
	if (bPlain) Tint(TEXT("Wash"), TEXT("Tint"), FLinearColor::White);
	const bool bAlbedo = bPlain || Picture(TEXT("Albedo"), {TEXT("Albedo"), TEXT("BC"), TEXT("Base Color"), TEXT("BaseColour"), TEXT("ScreenTexture"), TEXT("Texture_Upper")}, {TEXT("_BC"), TEXT("_Alb"), TEXT("_Albedo"), TEXT("_albedo"), TEXT("_BaseColor"), TEXT("Screens"), TEXT("_Indicator")});
	const bool bMasks = Picture(TEXT("Masks"), {TEXT("ReflectionMap"), TEXT("Masks"), TEXT("Relf"), TEXT("REFL"), TEXT("MREAO"), TEXT("Roghness"), TEXT("Texture_Lower")}, {TEXT("Gauge_01"), TEXT("TX_Pattern_02"), TEXT("MonitorIcon_AnimMask"), TEXT("_MREO"), TEXT("_Refl"), TEXT("_REFL"), TEXT("_Relf"), TEXT("_Reflection"), TEXT("_Mask")});
	const bool bAreas = Picture(TEXT("Areas"), {bPoster ? TEXT("ScreenTexture") : TEXT("AO"), TEXT("AOMasks"), TEXT("MaskAO"), TEXT("PaintMasks")}, {TEXT("MonitorGrid"), TEXT("_AOMasks"), TEXT("_AOMask"), TEXT("_AOmask"), TEXT("_AO_Paint")});
	if (Family == TEXT("MM_Ficsonium")) Tint(TEXT("Wash"), TEXT("Secondary Color"), FLinearColor::White);
	Set(TEXT("ShadePower"), Get(TEXT("AO Pow"), Get(TEXT("Ao Pow"), Get(TEXT("AO_Exp"), 1))));
	Set(TEXT("ShadeAmount"), Get(TEXT("AO Multi"), Get(TEXT("AO_Multiply"), 1)));
	if (bMachine)
	{
		Tint(TEXT("Composite"), TEXT("Composite_Color"), FLinearColor(0.524f, 0.559f, 0.609f));
		Tint(TEXT("Plastic"), TEXT("Plastic_Color"), FLinearColor(0.047f, 0.047f, 0.047f));
		Tint(TEXT("LampColor"), TEXT("StandardLight"), FLinearColor(0.98f, 0.898f, 0.556f));
		Tint(TEXT("HeatColor"), TEXT("GlowingLight"), FLinearColor(1, 0.3f, 0));
		Tint(TEXT("InputColor"), TEXT("Input_Color"), FLinearColor(1, 0.49f, 0));
		Tint(TEXT("OutputColor"), TEXT("Output_Color"), FLinearColor(0.011f, 1, 0.665f));
		Set(TEXT("LampAmount"), Get(TEXT("EmissiveLightIntensity"), 5));
		Set(TEXT("HeatAmount"), Get(TEXT("EmissiveHeatIntensity"), 7.5));
		Set(TEXT("SignAmount"), Get(TEXT("InputColorIntensity"), 5));
		return Materials[Path] = Made;
	}
	const bool bLegacy = Switch(Source, bDoor ? TEXT("bUseLegacy") : TEXT("bUseLegacyPaintTextures"), Family != TEXT("MM_BakedStencil_01") && Family != TEXT("MM_RotatingAssetBaked"));
	Set(TEXT("PaintMode"), Family == TEXT("MMU_Pipeline") ? 3 : bDoor ? 4 : Path.EndsWith(TEXT("MI_Railings")) ? 5 : !bPainted ? 0 : bLegacy ? 1 : bAreas ? 2 : 0);
	// The balls on the gift tree keep their own colors, whatever the part is painted with.
	if (!Switch(Source, TEXT("bUsePrimitiveCustomData"), true)) Tint(TEXT("OwnPaint"), TEXT("PrimaryPaintMetal_Color"), FLinearColor::Transparent);
	Set(TEXT("Tint"), Get(TEXT("PaintTintIntensity"), 1));
	Set(TEXT("NeedsPower"), Switch(Source, TEXT("bShouldReactToPower"), false) ? 1 : 0);
	Set(TEXT("GlowAmount"), !bMasks ? 0 : bBelt ? Get(TEXT("EmissiveStrength"), 0) : bDoor ? Get(TEXT("EmissivePower"), 5) : bShutter ? Get(TEXT("DefaultIntensity"), 5) : Switch(Source, TEXT("UseEmissive"), false) ? Get(TEXT("Emissive Strenght"), 3) : 0);
	if (bArrow && Picture(TEXT("Icons"), {TEXT("Icons")}, {}))
	{
		Tint(TEXT("SignColor"), TEXT("SwitchEmissiveColour"), FLinearColor::White);
		Set(TEXT("GlowAmount"), Get(TEXT("Train sign strength"), 3));
		// The picture that says where other parts glow is black on the sign, so it counts as 1 everywhere.
		Set(TEXT("GlowFloor"), -1);
	}
	// The dust on the second belt is in its glow too, at up to a fifth of a lamp, and the game's icon shows none of that.
	if (bBelt) Set(TEXT("GlowFloor"), 0.25);
	if (bAlbedo && (Family.Contains(TEXT("Monitor")) || Family.Contains(TEXT("Screens")) || Family.EndsWith(TEXT("_Indicator"))))
		Made->SetVectorParameterValue(TEXT("Screen"), FLinearColor::White);
	if (Family == TEXT("MMU_ProductionLight"))
	{
		// Nothing has power here, and for that a machine's status light blinks red.
		// shortcut: how fast and how bright is by eye, the files only name the pattern by number.
		Set(TEXT("GlowAmount"), Get(TEXT("DefaultIntensity"), 5));
		Made->SetVectorParameterValue(TEXT("Pulse"), FLinearColor(0, 1, 1));
	}
	// The last lift glows in its second paint color. Its icon still has a turquoise light.
	Set(TEXT("PaintedGlow"), Switch(Source, TEXT("bUseSeccondaryAsEmissiveColor"), false) ? 1 : 0);
	if (Switch(Source, TEXT("bUseEmissivePulse"), false))
		Made->SetVectorParameterValue(TEXT("Pulse"), FLinearColor(Get(bBelt ? TEXT("EmissivePulseMin") : TEXT("MinPulseEmissive"), 1),
			Get(bBelt ? TEXT("EmissivePulseMax") : TEXT("MaxPulseEmissive"), 1), Get(bBelt ? TEXT("PulseSpeed") : TEXT("PulseFrequency"), 1)));
	if (Family == TEXT("MM_SmartPowerSwitch_Screens"))
	{
		// shortcut: the game shows its three drawings in turn, for how long isn't known.
		Set(TEXT("ScreenMasks"), 3);
		Made->SetVectorParameterValue(TEXT("Wash"), FLinearColor::Black);
		Made->SetVectorParameterValue(TEXT("Screen"), FLinearColor(0.25f, 0.25f, 0.25f));
	}
	if (!bAlbedo && Family != TEXT("MM_Snow") && Family != TEXT("MMU_ConverterEffect"))
	{
		// The game draws these by a formula: a plate, dark unless its color has a name, and often a light with a color of its own.
		const auto Named = [&](std::initializer_list<const TCHAR*> Names, FLinearColor Found)
		{
			for (const TCHAR* Name : Names) Found = Color(Child(Source, TEXT("colors")), Name, Found);
			return Found;
		};
		Made->SetVectorParameterValue(TEXT("Wash"), Named({TEXT("BaseColor"), TEXT("ButtonColor"), TEXT("GlassColor")}, FLinearColor(0.01f, 0.01f, 0.01f)));
		Made->SetVectorParameterValue(TEXT("Screen"), Named({bBelt ? TEXT("Param") : TEXT("Emissive"), TEXT("Emissive_Color"), TEXT("ParticleColor")},
			bRift ? FLinearColor(0.46f, 0.14f, 0.66f) : FLinearColor::Black));
		if (!bBelt) Set(TEXT("NeedsPower"), 1);
	}
	if (Family == TEXT("MM_ConveyorBelt")) Tint(TEXT("Travel"), TEXT("ConveyorSpeed"), FLinearColor::Black);
	if (Spin != 0) Made->SetVectorParameterValue(TEXT("Spin"), Color(Child(Source, TEXT("colors")), TEXT("Rotation Axis"), FLinearColor(0, 0, 1)) * Spin);
	Set(TEXT("Flutter"), Flutter);
	if (Swing > 0)
	{
		Picture(TEXT("Masks"), {}, {TEXT("_MASKS")});
		Set(TEXT("Swing"), Swing);
		Set(TEXT("SwingSpeed"), Get(TEXT("Swingspeed"), 0));
		// The color is by eye, from the icon. The game's material doesn't ask for power, unlike those of machines.
		Made->SetVectorParameterValue(TEXT("GlowColor"), FLinearColor(1, 0.8f, 0.45f));
		Set(TEXT("GlowAmount"), 5 * Get(TEXT("Intensity"), 2));
		return Materials[Path] = Made;
	}
	// Where the top slat of a garage door is, in cm. The number for a gate is the game's.
	if (bRoller) Set(TEXT("Top"), 770);
	Set(TEXT("Length"), Get(TEXT("DoorLengt"), 0));
	if (bDoor || bShutter) Tint(TEXT("LockedColor"), bDoor ? TEXT("ClosedColour") : TEXT("Closed Emissive Color"), FLinearColor::Red);
	Tint(TEXT("GlowColor"), Family == TEXT("MMU_WorkB_Furnace") ? TEXT("Emissive_Color") : Family == TEXT("MMU_ConverterEffect") ? TEXT("Emissive") : bDoor ? TEXT("AutoColour") : bJunction ? TEXT("Closed Emissive Color") : bShutter ? TEXT("Open Emissive Color") : TEXT("Emissive Color"), Family == TEXT("MMU_ProductionLight") ? FLinearColor(1, 0, 0) : FLinearColor::White);
	Made->SetVectorParameterValue(TEXT("Bias"), FLinearColor(Get(bBelt ? TEXT("ThresholdA") : TEXT("PrimaryBias"), 0.25), Get(bBelt ? TEXT("ThresholdB") : TEXT("SecondaryBias"), 0.5), 0));
	const bool bMirrored = Switch(Source, TEXT("bIsUsingMirroredNormalTexture"), false) || Switch(Source, TEXT("bResolveMirroredTexture"), false);
	if (bMirrored) Made->SetVectorParameterValue(TEXT("Mirror"), FLinearColor(1, 1, 0));
	// Without a mask, a surface is taken to be plain and dull.
	if (!bMasks) Made->SetVectorParameterValue(TEXT("RoughRange"), FLinearColor(0.7f, 0.7f, 1));
	return Materials[Path] = Made;
}
