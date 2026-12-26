#include "ConnectionMarks.h"

#include "Components/InstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "GlbMaterial.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "PartView.h"
#include "PlaySettings.h"

namespace
{
/** mIndicatorSpeed of the pump's hologram, in cm a second. */
constexpr float RingSpeed = 2000;
/** The opacity of the game's materials for inputs and outputs. */
constexpr float Cover = 0.7f;

/** The colors of the game's own materials for these. */
FLinearColor ColorOf(const FString& Name)
{
	if (Name == TEXT("input")) return FLinearColor(1, 0.146048f, 0.046377f);
	if (Name == TEXT("output")) return FLinearColor(0.010647f, 0.453125f, 0.204673f);
	if (Name == TEXT("power")) return FLinearColor(1, 0.654768f, 0.057292f);
	return FLinearColor::White;
}
}

UConnectionMarks::UConnectionMarks()
{
	PrimaryComponentTick.bCanEverTick = true;
	PrimaryComponentTick.bStartWithTickEnabled = false;
}

UInstancedStaticMeshComponent* UConnectionMarks::Layer(const FString& Key, UStaticMesh* Mesh, const FString& Color)
{
	if (const TObjectPtr<UInstancedStaticMeshComponent>* Known = Layers.Find(Key)) return *Known;
	UInstancedStaticMeshComponent* Made = NewObject<UInstancedStaticMeshComponent>(GetOwner());
	Made->SetStaticMesh(Mesh);
	UMaterialInterface* Paint = Color == TEXT("lift") ? MakeHologramPaint(FPlaySettings::Get().Fits, this) : MakeTint(ColorOf(Color), Color == TEXT("input") || Color == TEXT("output") ? Cover : 1, this);
	for (int32 Slot = 0; Slot < Mesh->GetStaticMaterials().Num(); ++Slot) Made->SetMaterial(Slot, Paint);
	Made->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Made->SetCastShadow(false);
	Made->RegisterComponent();
	return Layers.Add(Key, Made);
}

void UConnectionMarks::Show(const FJsonObject& Reply, TFunctionRef<UStaticMesh*(const FString&)> ModelFrom)
{
	TMap<UInstancedStaticMeshComponent*, TArray<FTransform>> Wanted;
	const TArray<TSharedPtr<FJsonValue>>*Marks, *Ways;
	Runners = nullptr;
	if (Reply.TryGetArrayField(TEXT("marks"), Marks))
		for (const TSharedPtr<FJsonValue>& Value : *Marks)
		{
			const FJsonObject& Mark = *Value->AsObject();
			const FString Model = Mark.GetStringField(TEXT("model")), Color = Mark.GetStringField(TEXT("color"));
			UStaticMesh* Mesh = ModelFrom(Model);
			if (!Mesh) continue;
			Wanted.FindOrAdd(Layer(Model + Color, Mesh, Color)).Add(ToTransform(Mark.GetArrayField(TEXT("at"))));
			if (Color == TEXT("lift")) Runners = Layer(Model + TEXT("small"), Mesh, Color);
		}
	for (const auto& [Key, Meshes] : Layers)
	{
		const TArray<FTransform>* Places = Wanted.Find(Meshes);
		if (Meshes == Runners && !Places) continue;
		if (!Places && Meshes->GetInstanceCount() == 0) continue;
		Meshes->ClearInstances();
		if (Places) Meshes->AddInstances(*Places, false, true);
	}

	Paths.Reset();
	Longest = 0;
	if (Runners && Reply.TryGetArrayField(TEXT("paths"), Ways))
		for (const TSharedPtr<FJsonValue>& Value : *Ways)
		{
			FPath& Path = Paths.AddDefaulted_GetRef();
			Path.From = Value->AsObject()->GetNumberField(TEXT("from"));
			const TArray<TSharedPtr<FJsonValue>>& N = Value->AsObject()->GetArrayField(TEXT("line"));
			for (int32 I = 0; I + 2 < N.Num(); I += 3) Path.Line.Emplace(N[I]->AsNumber(), N[I + 1]->AsNumber(), N[I + 2]->AsNumber());
			float Length = Path.From;
			for (int32 I = 1; I < Path.Line.Num(); ++I) Length += FVector::Dist(Path.Line[I - 1], Path.Line[I]);
			Longest = FMath::Max(Longest, Length);
		}
	if (Paths.IsEmpty())
	{
		Travelled = 0;
		if (Runners) Runners->ClearInstances();
	}
	SetComponentTickEnabled(!Paths.IsEmpty());
}

void UConnectionMarks::TickComponent(float DeltaTime, ELevelTick Type, FActorComponentTickFunction* Function)
{
	Super::TickComponent(DeltaTime, Type, Function);
	if (!Runners || Longest <= 0) return;
	Travelled = FMath::Fmod(Travelled + DeltaTime * RingSpeed, Longest);
	TArray<FTransform> Places;
	for (const FPath& Path : Paths)
	{
		float Left = Travelled - Path.From;
		for (int32 I = 1; Left >= 0 && I < Path.Line.Num(); ++I)
		{
			const FVector Step = Path.Line[I] - Path.Line[I - 1];
			const float Length = Step.Size();
			if (Left < Length)
			{
				Places.Emplace(Step.ToOrientationQuat(), Path.Line[I - 1] + Step * (Left / Length));
				break;
			}
			Left -= Length;
		}
	}
	Runners->ClearInstances();
	Runners->AddInstances(Places, false, true);
}

void UConnectionMarks::Hide()
{
	Show(FJsonObject(), [](const FString&) -> UStaticMesh* { return nullptr; });
}

int32 UConnectionMarks::Num() const
{
	int32 Count = 0;
	for (const auto& [Key, Meshes] : Layers)
		if (Meshes != Runners) Count += Meshes->GetInstanceCount();
	return Count;
}
