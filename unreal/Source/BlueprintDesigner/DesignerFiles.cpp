#include "DesignerPawn.h"

#include "BuildHands.h"
#include "DesignerRoom.h"
#include "Misc/Paths.h"
#include "PartView.h"

#include "Windows/AllowWindowsPlatformTypes.h"
#include <commdlg.h>
#include "Windows/HideWindowsPlatformTypes.h"

// Opening and saving, and what the helper answers.

namespace
{
FString ChooseBlueprint()
{
	TCHAR File[1024] = TEXT("");
	const FString Folder = FPlatformMisc::GetEnvironmentVariable(TEXT("LOCALAPPDATA")) / TEXT("FactoryGame/Saved/SaveGames/blueprints");
	const FString Start = Folder.Replace(TEXT("/"), TEXT("\\"));
	OPENFILENAMEW Dialog = {};
	Dialog.lStructSize = sizeof(Dialog);
	Dialog.lpstrFilter = L"Blueprints (*.sbp)\0*.sbp\0";
	Dialog.lpstrFile = File;
	Dialog.nMaxFile = UE_ARRAY_COUNT(File);
	Dialog.lpstrInitialDir = *Start;
	Dialog.Flags = OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR;
	return GetOpenFileNameW(&Dialog) ? FString(File) : FString();
}
}

void ADesignerPawn::ChooseFile()
{
	const FString Path = ChooseBlueprint();
	if (!Path.IsEmpty()) Open(Path);
}

void ADesignerPawn::Open(const FString& Path)
{
	Message = TEXT("Opening...");
	AskedToOpen = FPlatformTime::Seconds();
	Ask(TEXT("open"), [&Path](FJsonObject& Request) { Request.SetStringField(TEXT("path"), FPaths::ConvertRelativePathToFull(Path)); });
}

void ADesignerPawn::Save(const FString& Path, bool bReplace)
{
	AskedHere.Empty();
	Ask(TEXT("save"), [&](FJsonObject& Request)
	{
		Request.SetStringField(TEXT("path"), Path);
		Request.SetBoolField(TEXT("replace"), bReplace);
	});
}

void ADesignerPawn::Hear(const FJsonObject& Reply)
{
	const FString Is = Reply.GetStringField(TEXT("is"));
	const TArray<TSharedPtr<FJsonValue>>* Sides;
	// That of a piece of a railroad kit is only for its screen.
	if (Is != TEXT("kitPiece") && Reply.TryGetArrayField(TEXT("room"), Sides))
	{
		const FVector Size((*Sides)[0]->AsNumber(), (*Sides)[1]->AsNumber(), (*Sides)[2]->AsNumber());
		if (Size != RoomSize) Room->SetSize(Size, *Parts);
		RoomSize = Size;
	}
	if (Is == TEXT("opened") || Is == TEXT("nothing") || Is == TEXT("failed")) bStarting = false;
	if (Is == TEXT("opened"))
	{
		bHasBlueprint = true;
		bOpenArea = Reply.HasField(TEXT("isArea"));
		// Beside the original under another name, as the web editor suggests, so the original stays as it is.
		const FString Path = Reply.GetStringField(TEXT("path")), Ending = TEXT(" (edited)");
		SavePath = Path.IsEmpty() ? Path : FPaths::GetPath(Path) / FPaths::GetBaseFilename(Path) + (FPaths::GetBaseFilename(Path).EndsWith(Ending) ? FString() : Ending) + TEXT(".sbp");
		// Work that was brought back goes on in the file it was saved to. That still asks once.
		Reply.TryGetStringField(TEXT("savePath"), SavePath);
		MayReplace.Empty();
		Parts->Clear();
		Parts->Apply(Reply);
		Enter();
		UE_LOG(LogTemp, Display, TEXT("Opened %d parts, %.2f s after asking and %.1f s after the program started"), Parts->Num(), FPlatformTime::Seconds() - AskedToOpen, FPlatformTime::Seconds() - GStartTime);
		Message = FString::Printf(TEXT("%s, %d parts"), *Reply.GetStringField(TEXT("name")), Parts->Num());
		Reply.TryGetStringField(TEXT("message"), Message);
	}
	else if (Is == TEXT("changed")) Parts->Apply(Reply);
	else if (Is == TEXT("hands")) Hands->Hear(Reply);
	else if (Is == TEXT("quick")) Hands->HearSimilar(Reply);
	else if (Is == TEXT("beside")) Hands->HearBeside(Reply);
	else if (Is == TEXT("saved"))
	{
		MayReplaceUntil = MAX_dbl;
		SavePath = MayReplace = Reply.GetStringField(TEXT("path"));
		Message = FString::Printf(TEXT("Saved \"%s\" in \"%s\""), *FPaths::GetBaseFilename(SavePath), *FPaths::GetPathLeaf(FPaths::GetPath(SavePath)));
	}
	else if (Is == TEXT("exists"))
	{
		if (AskedHere.IsEmpty() || Reply.GetStringField(TEXT("path")) != AskedHere) return;
		MayReplace = AskedHere;
		MayReplaceUntil = GetWorld()->GetRealTimeSeconds() + 10;
		Message = TEXT("There is an edited copy already. Save again to replace it. The old one is kept as a backup.");
	}
	else if (Is == TEXT("nothing") || Is == TEXT("deleted")) Reply.TryGetStringField(TEXT("message"), Message);
	else if (Is == TEXT("failed"))
	{
		Hands->Fail();
		Parts->HideGhost();
		Reply.TryGetStringField(TEXT("message"), Message);
	}
	if (Is == TEXT("saved") || Is == TEXT("exists") || ((Is == TEXT("hands") || Is == TEXT("failed")) && Reply.HasField(TEXT("message")))) ++Messages;
	// After the parts on screen are up to date.
	Tools->Hear(Reply);
}
