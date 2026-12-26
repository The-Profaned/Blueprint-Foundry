#pragma once

#include "CoreMinimal.h"

class UMaterialInstanceDynamic;
class UMaterialInterface;
struct FGlb;

/** Makes one of a glTF file's materials. A material that isn't in the file gets the plain default. */
UMaterialInterface* MakeGlbMaterial(const FGlb& Glb, int32 Index, UObject* Outer);

/** One plain colour, for shapes without a model. It is see-through if the colour is. */
UMaterialInstanceDynamic* MakePaint(const FLinearColor& Color, UObject* Outer);
