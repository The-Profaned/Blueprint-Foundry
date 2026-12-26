#pragma once

#include "CoreMinimal.h"

/**
 * Moves files to the Windows Recycle Bin, without a window. True only when it holds all of them now. Never deletes
 * one for good: a file that can't go there, such as on a drive without a bin, stays. On false, some may have been moved.
 */
bool MoveToRecycleBin(const TArray<FString>& Files);
