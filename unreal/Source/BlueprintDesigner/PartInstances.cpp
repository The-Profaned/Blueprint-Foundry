#include "PartInstances.h"

#include "Components/InstancedStaticMeshComponent.h"
#include "Components/LocalLightComponent.h"
#include "Engine/StaticMesh.h"

void UPartInstances::Add(const FString& Id, const FTransform& At, const TArray<FPartDraw>& Draws, const FPartPaint& Paint)
{
	FPart& Part = Parts.Add(Id, {At, Draws, Paint});
	Draw(Part);
	for (const FPartDraw& Own : Draws)
		for (const TSharedPtr<FJsonValue>& Lamp : Own.Lamps) Part.Lights.Add(UGameModels::Light(GetOwner(), *Lamp->AsObject(), At));
}

void UPartInstances::Remove(const FString& Id)
{
	FPart Part;
	if (!Parts.RemoveAndCopyValue(Id, Part)) return;
	Erase(Part);
	for (ULocalLightComponent* Light : Part.Lights) Light->DestroyComponent();
}

void UPartInstances::SetHidden(const FString& Id, bool bHidden)
{
	if (FPart* Part = Parts.Find(Id)) Hide(*Part, &FPart::bHidden, bHidden);
}

void UPartInstances::SetBuilding(const FString& Id, bool bBuilding)
{
	if (FPart* Part = Parts.Find(Id)) Hide(*Part, &FPart::bBuilding, bBuilding);
}

void UPartInstances::Hide(FPart& Part, bool FPart::* Why, bool bHidden)
{
	if (Part.*Why == bHidden) return;
	Part.*Why = bHidden;
	for (ULocalLightComponent* Light : Part.Lights) Light->SetVisibility(!Part.bHidden && !Part.bBuilding);
	Draw(Part);
}

void UPartInstances::SetOver(const FString& Id, UMaterialInterface* Over, bool bReplaces)
{
	FPart* Part = Parts.Find(Id);
	if (!Part || Part->Over == Over) return;
	Part->Over = Over;
	Part->bReplaces = bReplaces;
	Draw(*Part);
}

void UPartInstances::SetState(const FString& Id, float State)
{
	FPart* Part = Parts.Find(Id);
	if (!Part) return;
	Part->Paint[PartStateAt] = State;
	for (const auto& [Batch, Instance] : Part->Instances) Batch->SetCustomDataById(Instance, MakeArrayView(Part->Paint));
}

void UPartInstances::Move(const FString& Id, int32 Draw, const FTransform& To)
{
	FPart* Part = Parts.Find(Id);
	if (!Part) return;
	const FTransform From = Part->Draws[Draw].At;
	Part->Draws[Draw].At = To;
	// Empty while the part is hidden.
	if (!Part->Instances.IsValidIndex(Draw)) return;
	const auto& [Batch, Instance] = Part->Instances[Draw];
	Batch->SetHasPerInstancePrevTransforms(true);
	Batch->UpdateInstanceTransformById(Instance, To * Part->At, true);
	Batch->SetPreviousTransformById(Instance, From * Part->At, true);
}

void UPartInstances::Wear(const FString& Id, int32 Number, const TArray<UMaterialInterface*>& Materials)
{
	FPart* Part = Parts.Find(Id);
	if (!Part) return;
	Part->Draws[Number].Materials = Materials;
	Draw(*Part);
}

void UPartInstances::Draw(FPart& Part)
{
	Erase(Part);
	if (Part.bHidden || Part.bBuilding) return;
	for (const FPartDraw& Own : Part.Draws)
	{
		FPartDraw Shown = Own;
		if (Part.Over && Part.bReplaces) Shown.Materials.Init(Part.Over, Own.Mesh->GetStaticMaterials().Num());
		UInstancedStaticMeshComponent* Batch = BatchFor(Shown, Part.bReplaces ? nullptr : Part.Over);
		const FPrimitiveInstanceId Instance = Batch->AddInstanceById(Own.At * Part.At, true);
		Batch->SetCustomDataById(Instance, MakeArrayView(Part.Paint));
		Part.Instances.Emplace(Batch, Instance);
	}
}

void UPartInstances::Erase(FPart& Part)
{
	for (const auto& [Batch, Instance] : Part.Instances) Batch->RemoveInstanceById(Instance);
	Part.Instances.Reset();
}

UInstancedStaticMeshComponent* UPartInstances::BatchFor(const FPartDraw& Draw, UMaterialInterface* Over)
{
	const TTuple<UStaticMesh*, TArray<UMaterialInterface*>, UMaterialInterface*, bool> Key(Draw.Mesh, Draw.Materials, Over, Draw.bDims);
	if (const TObjectPtr<UInstancedStaticMeshComponent>* Known = Batches.Find(Key)) return *Known;
	// The owner keeps its components, and they keep their mesh and materials.
	UInstancedStaticMeshComponent* Batch = NewObject<UInstancedStaticMeshComponent>(GetOwner());
	Batch->SetStaticMesh(Draw.Mesh);
	for (int32 I = 0; I < Draw.Materials.Num(); ++I)
		if (Draw.Materials[I]) Batch->SetMaterial(I, Draw.Materials[I]);
	Batch->SetOverlayMaterial(Over);
	Batch->SetNumCustomDataFloats(PartPaintCount);
	Batch->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Batch->bAffectDistanceFieldLighting = Draw.bDims;
	if (bCuts) Batch->ShadowCacheInvalidationBehavior = EShadowCacheInvalidationBehavior::Always;
	Batch->RegisterComponent();
	return Batches.Add(Key, Batch);
}
