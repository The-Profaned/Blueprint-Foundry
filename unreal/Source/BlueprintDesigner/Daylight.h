#pragma once

#include "CoreMinimal.h"

class UWorld;

/** Lights the world like midday in the game's starting area, from the numbers its own level and sky are set to. */
void MakeDaylight(UWorld& World);
