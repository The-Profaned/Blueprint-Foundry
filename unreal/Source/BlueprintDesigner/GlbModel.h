#pragma once

#include "CoreMinimal.h"

class UStaticMesh;

/**
 * Loads a model that was exported from the person's own game: glTF binary, in metres with Y up,
 * placed relative to the part's origin. Null if the file can't be used.
 */
UStaticMesh* LoadGlb(const FString& Path, UObject* Outer);
