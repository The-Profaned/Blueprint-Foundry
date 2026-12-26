#pragma once

#include "CoreMinimal.h"

/**
 * The folder with parts.json: the one chosen here or in the current Windows app, or else Usual.
 * Asks if neither has it, and remembers the answer for both apps. Empty if the person has none.
 */
FString FindModelsFolder(const FString& Usual);

/** Asks for the folder and remembers it for the next start. Empty if none was chosen, or it has no models. */
FString ChooseModelsFolder();
