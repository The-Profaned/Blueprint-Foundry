#pragma once

#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "ScreenData.generated.h"

// What the helper answers to the requests in helper/screens.ts, field by field. Parts and items are
// named by their class path, pictures by the game's own path to the texture.

USTRUCT()
struct FScreenCost
{
	GENERATED_BODY()

	UPROPERTY()
	FString ItemPath;
	UPROPERTY()
	double Amount = 0;
};

/** One line about a part, such as "Power use" and "4 MW". */
USTRUCT()
struct FScreenFact
{
	GENERATED_BODY()

	UPROPERTY()
	FString Name;
	UPROPERTY()
	FString Value;
};

USTRUCT()
struct FScreenPart
{
	GENERATED_BODY()

	/** The game's name, which every material of a wall or foundation shares. */
	UPROPERTY()
	FString Name;
	/** A name that no other part has. */
	UPROPERTY()
	FString FullName;
	/** What the person's own game says about it. Empty when that isn't on this computer. */
	UPROPERTY()
	FString About;
	UPROPERTY()
	TArray<FScreenFact> Facts;
	UPROPERTY()
	FString Material;
	UPROPERTY()
	TArray<FScreenCost> Cost;
	/** The length in cm that the cost pays for. 0 for a part with one price. */
	UPROPERTY()
	double PerLength = 0;
};

USTRUCT()
struct FScreenGroup
{
	GENERATED_BODY()

	UPROPERTY()
	FString Name;
	/** The materials to choose from. Parts in another material than the chosen one are not shown. */
	UPROPERTY()
	TArray<FString> Materials;
	UPROPERTY()
	TArray<FString> Parts;
};

USTRUCT()
struct FScreenCategory
{
	GENERATED_BODY()

	UPROPERTY()
	FString Name;
	UPROPERTY()
	TArray<FScreenGroup> Groups;
};

USTRUCT()
struct FScreenItem
{
	GENERATED_BODY()

	UPROPERTY()
	FString Name;
	UPROPERTY()
	FString Icon;
	/** Belts carry it. */
	UPROPERTY()
	bool IsSolid = false;
};

/** What an output of a smart splitter can have in place of an item. */
USTRUCT()
struct FScreenRule
{
	GENERATED_BODY()

	UPROPERTY()
	FString Path;
	UPROPERTY()
	FString Name;
	UPROPERTY()
	FString About;
};

/** A picture that a blueprint can have. */
USTRUCT()
struct FScreenIcon
{
	GENERATED_BODY()

	UPROPERTY()
	int32 Id = 0;
	UPROPERTY()
	FString Name;
	/** Building, Part, Equipment, Monochrome, Material, Custom or MapStamp. */
	UPROPERTY()
	FString Type;
	UPROPERTY()
	FString Icon;
};

USTRUCT()
struct FScreenDesigner
{
	GENERATED_BODY()

	UPROPERTY()
	int32 Mark = 0;
	UPROPERTY()
	FString Name;
	/** Along each side, in metres. */
	UPROPERTY()
	int32 Size = 0;
};

/** A swatch or a material, which a hotbar slot can hold by its id. */
USTRUCT()
struct FScreenPaint
{
	GENERATED_BODY()

	UPROPERTY()
	FString Id;
	UPROPERTY()
	FString Name;
};

/** What doesn't change while the designer runs. */
USTRUCT()
struct FScreenCatalog
{
	GENERATED_BODY()

	UPROPERTY()
	TArray<FScreenCategory> Categories;
	UPROPERTY()
	TMap<FString, FScreenPart> Parts;
	UPROPERTY()
	TMap<FString, FScreenItem> Items;
	UPROPERTY()
	TArray<FScreenRule> Rules;
	UPROPERTY()
	TArray<FScreenIcon> Icons;
	UPROPERTY()
	TArray<FScreenDesigner> Designers;
	UPROPERTY()
	TArray<FScreenPaint> Materials;
};

USTRUCT()
struct FScreenBlueprint
{
	GENERATED_BODY()

	UPROPERTY()
	FString Name;
	UPROPERTY()
	FString Path;
	UPROPERTY()
	FString Date;
	/** The same as a number, to sort by. */
	UPROPERTY()
	double Modified = 0;
	UPROPERTY()
	FString Description;
	UPROPERTY()
	FString Icon;
	UPROPERTY()
	FLinearColor Color = FLinearColor::Black;
	/** The id of the subcategory it is in, or empty. */
	UPROPERTY()
	FString Subcategory;
};

USTRUCT()
struct FScreenSubcategory
{
	GENERATED_BODY()

	UPROPERTY()
	FString Id;
	UPROPERTY()
	FString Name;
};

/** What the person sorts blueprints into. The ids stay when the names change. */
USTRUCT()
struct FScreenShelf
{
	GENERATED_BODY()

	UPROPERTY()
	FString Id;
	UPROPERTY()
	FString Name;
	/** The game's number for the icon, or below zero for none. */
	UPROPERTY()
	int32 IconId = -1;
	UPROPERTY()
	FString Icon;
	UPROPERTY()
	TArray<FScreenSubcategory> Subcategories;
};

/** One of the person's worlds. The game keeps the blueprints of each apart. */
USTRUCT()
struct FScreenWorld
{
	GENERATED_BODY()

	UPROPERTY()
	FString Name;
	UPROPERTY()
	TArray<FScreenShelf> Categories;
	UPROPERTY()
	TArray<FScreenBlueprint> Blueprints;
};

USTRUCT()
struct FScreenWorlds
{
	GENERATED_BODY()

	/** The folder that holds one folder for each world. */
	UPROPERTY()
	FString Folder;
	UPROPERTY()
	TArray<FScreenWorld> Worlds;
	/** The id of the category or subcategory that was just added, or empty. */
	UPROPERTY()
	FString Added;
	/** What was sorted in the game is still being read. */
	UPROPERTY()
	bool Reading = false;
	/** The game runs, so its saves aren't read. */
	UPROPERTY()
	bool GameRuns = false;
};

USTRUCT()
struct FScreenProblem
{
	GENERATED_BODY()

	UPROPERTY()
	FString Id;
	UPROPERTY()
	FString Name;
	UPROPERTY()
	FString Text;
	/** "error" for what the game refuses, "warning" for what it allows. */
	UPROPERTY()
	FString Severity;
};

/** What goes into or comes out of a machine. */
USTRUCT()
struct FScreenFlow
{
	GENERATED_BODY()

	UPROPERTY()
	FString Item;
	UPROPERTY()
	FString Name;
	/** Each time, or 0 for what has no times. Cubic metres for a liquid or gas. */
	UPROPERTY()
	double Amount = 0;
	/** At the machine's clock speed. */
	UPROPERTY()
	double PerMinute = 0;
};

USTRUCT()
struct FScreenRecipe
{
	GENERATED_BODY()

	UPROPERTY()
	FString Path;
	UPROPERTY()
	FString Name;
	/** The heading it goes under. */
	UPROPERTY()
	FString Group;
	/** At the machine's clock speed. */
	UPROPERTY()
	double Seconds = 0;
	UPROPERTY()
	TArray<FScreenFlow> Ingredients;
	UPROPERTY()
	TArray<FScreenFlow> Products;
};

/** One of the things that a generator can burn, at its clock speed. */
USTRUCT()
struct FScreenFuel
{
	GENERATED_BODY()

	UPROPERTY()
	FString Item;
	UPROPERTY()
	FString Name;
	UPROPERTY()
	double PerMinute = 0;
	/** The cubic metres that it needs each minute. */
	UPROPERTY()
	double Water = 0;
	/** What is left of it. Without a name when nothing is. */
	UPROPERTY()
	FScreenFlow Waste;
};

USTRUCT()
struct FScreenClock
{
	GENERATED_BODY()

	UPROPERTY()
	double Percent = 100;
	UPROPERTY()
	int32 Sloops = 0;
	UPROPERTY()
	int32 MaxSloops = 0;
	UPROPERTY()
	bool CanOverclock = false;
	/** 0 for a part without a clock speed. */
	UPROPERTY()
	double MaxPercent = 0;
};

/** In MW. Those that a part doesn't have stay 0. */
USTRUCT()
struct FScreenPower
{
	GENERATED_BODY()

	UPROPERTY()
	double Use = 0;
	UPROPERTY()
	double Production = 0;
	UPROPERTY()
	double Min = 0;
	UPROPERTY()
	double Max = 0;
};

USTRUCT()
struct FScreenOutput
{
	GENERATED_BODY()

	/** The game's number for it. */
	UPROPERTY()
	int32 Output = 0;
	UPROPERTY()
	FString Side;
	/** The paths of items and rules. */
	UPROPERTY()
	TArray<FString> Items;
};

USTRUCT()
struct FScreenSplitter
{
	GENERATED_BODY()

	/** From left to right. Empty for other parts. */
	UPROPERTY()
	TArray<FScreenOutput> Outputs;
	/** An output can have more than one item. */
	UPROPERTY()
	bool IsProgrammable = false;
};

USTRUCT()
struct FScreenFloor
{
	GENERATED_BODY()

	/** Its stop. */
	UPROPERTY()
	FString Id;
	UPROPERTY()
	FString Name;
	/** Below zero for none. */
	UPROPERTY()
	int32 Icon = -1;
	UPROPERTY()
	TArray<double> Color;
};

USTRUCT()
struct FScreenSong
{
	GENERATED_BODY()

	UPROPERTY()
	int32 Id = 0;
	UPROPERTY()
	FString Name;
};

USTRUCT()
struct FScreenElevator
{
	GENERATED_BODY()

	UPROPERTY()
	FString Id;
	UPROPERTY()
	int32 Song = 0;
	/** From top to bottom. Empty for other parts. */
	UPROPERTY()
	TArray<FScreenFloor> Floors;
	UPROPERTY()
	TArray<FScreenSong> Songs;
};

/** Where a railway switch leads: the position counts from 0, from left to right. */
USTRUCT()
struct FScreenRailSwitch
{
	GENERATED_BODY()

	UPROPERTY()
	int32 Position = 0;
	/** Zero for other parts. */
	UPROPERTY()
	int32 Count = 0;
};

/** A number that the game shows about a part, from helper/readings.ts. */
USTRUCT()
struct FScreenReading
{
	GENERATED_BODY()

	UPROPERTY()
	FString Name;
	UPROPERTY()
	FString Value;
	/** How full its bar is, from 0 to 1. Below zero there is no bar. */
	UPROPERTY()
	float Share = -1;
};

USTRUCT()
struct FScreenReadingGroup
{
	GENERATED_BODY()

	UPROPERTY()
	FString Title;
	UPROPERTY()
	TArray<FScreenReading> Rows;
};

USTRUCT()
struct FScreenReadings
{
	GENERATED_BODY()

	/** Empty for parts without any. */
	UPROPERTY()
	TArray<FScreenReadingGroup> Groups;
	/** Why the part doesn't work, or empty. */
	UPROPERTY()
	FString Note;
};

/** What one part is set to, from helper/machines.ts. */
USTRUCT()
struct FScreenMachine
{
	GENERATED_BODY()

	UPROPERTY()
	FString Id;
	UPROPERTY()
	FString Type;
	UPROPERTY()
	FString Name;
	/** Empty when none is set. */
	UPROPERTY()
	FString Recipe;
	UPROPERTY()
	TArray<FScreenRecipe> Recipes;
	UPROPERTY()
	TArray<FScreenFuel> Fuels;
	UPROPERTY()
	FScreenClock Clock;
	UPROPERTY()
	FScreenPower Power;
	UPROPERTY()
	FScreenSplitter Splitter;
	/** For an elevator and its stops. */
	UPROPERTY()
	FScreenElevator Elevator;
	/** E turns it without a screen, as with a door. */
	UPROPERTY()
	FScreenRailSwitch RailSwitch;
	UPROPERTY()
	FScreenReadings Readings;
	/** Whether its settings can be copied, and whether there are copied ones for it. */
	UPROPERTY()
	bool CanCopy = false;
	UPROPERTY()
	bool CanPaste = false;

	/** The helper's `sign` as it is, which SSignScreen changes. Null for other parts. */
	TSharedPtr<FJsonObject> Sign;
	/** The helper's `options` as they are, for SDeviceScreen. Null for other parts. */
	TSharedPtr<FJsonObject> Options;

	/** Below zero for anything but a door in a wall. E switches it without a screen. */
	int32 Door() const { return Options && Options->HasField(TEXT("door")) ? Options->GetIntegerField(TEXT("door")) : -1; }
	bool HasStandby() const { return Options && Options->HasField(TEXT("isPaused")); }
	bool IsPaused() const { return HasStandby() && Options->GetBoolField(TEXT("isPaused")); }

	bool IsMachine() const { return !Recipes.IsEmpty() || Clock.MaxPercent > 0; }
	/** Whether there is anything to set. */
	bool HasSettings() const { return IsMachine() || Sign || Options || !Splitter.Outputs.IsEmpty() || !Elevator.Floors.IsEmpty() || RailSwitch.Count > 0; }
	/** Whether E does anything. Some parts only have numbers to show. */
	bool HasScreen() const { return HasSettings() || !Readings.Groups.IsEmpty(); }
};

/** One piece that the helper made from a straight railroad, from helper/kit.ts. */
USTRUCT()
struct FScreenKitPiece
{
	GENERATED_BODY()

	UPROPERTY()
	FString Id;
	UPROPERTY()
	FString Name;
	/** The heading it goes under. */
	UPROPERTY()
	FString Group;
	/** "ready", "changed" for one that isn't quite as asked, or "impossible". Message says why. */
	UPROPERTY()
	FString State;
	UPROPERTY()
	FString Message;
	/** How many. */
	UPROPERTY()
	int32 Parts = 0;
	UPROPERTY()
	TArray<FScreenCost> Cost;
	/** Where to point to place it, if that isn't the middle of what it snaps to. Empty for the others. */
	UPROPERTY()
	FString Aim;
	/** The id of a piece that is this one turned round. Empty for most. */
	UPROPERTY()
	FString Same;
	/** What the saved blueprint gets. */
	UPROPERTY()
	FString Icon;
	UPROPERTY()
	FLinearColor Color = FLinearColor::Transparent;
};

USTRUCT()
struct FScreenKitNote
{
	GENERATED_BODY()

	/** "blocked" or "warning". */
	UPROPERTY()
	FString Severity;
	UPROPERTY()
	FString Message;
};

/** Sizes are in cm. */
USTRUCT()
struct FScreenStraight
{
	GENERATED_BODY()

	UPROPERTY()
	double Length = 0;
	UPROPERTY()
	double Width = 0;
	UPROPERTY()
	int32 Tracks = 0;
};

USTRUCT()
struct FScreenKit
{
	GENERATED_BODY()

	UPROPERTY()
	FScreenStraight Straight;
	/** Of the hills, in degrees. */
	UPROPERTY()
	double Slope = 0;
	/** The designer that the pieces fit in. */
	UPROPERTY()
	int32 Mark = 0;
	/** In the order to show. */
	UPROPERTY()
	TArray<FString> Groups;
	UPROPERTY()
	TArray<FScreenKitNote> Notes;
	UPROPERTY()
	TArray<FScreenKitPiece> Pieces;
};

/** The open blueprint as a whole. */
USTRUCT()
struct FScreenAbout
{
	GENERATED_BODY()

	UPROPERTY()
	FString Name;
	UPROPERTY()
	FString Description;
	UPROPERTY()
	int32 IconId = 0;
	UPROPERTY()
	FString Icon;
	UPROPERTY()
	FLinearColor Color = FLinearColor::Black;
	/** The designer it fits in: 1, 2 or 3. */
	UPROPERTY()
	int32 Mark = 0;
	/** How many. */
	UPROPERTY()
	int32 Parts = 0;
	UPROPERTY()
	TArray<FScreenCost> Cost;
	/** Kinds of part that Cost leaves out, because their price isn't known. */
	UPROPERTY()
	int32 Unknown = 0;
	UPROPERTY()
	TArray<FScreenProblem> Problems;
	/** There are changes that no file has yet. */
	UPROPERTY()
	bool IsChanged = false;
	UPROPERTY()
	TArray<FScreenPaint> Swatches;
};
