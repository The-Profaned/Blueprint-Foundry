#include "ModelsFolder.h"

#include "Dom/JsonObject.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformMisc.h"
#include "Misc/App.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

#include "Windows/AllowWindowsPlatformTypes.h"
#include <shlobj.h>
#include "Windows/HideWindowsPlatformTypes.h"

namespace
{
bool HasModels(const FString& Folder) { return !Folder.IsEmpty() && FPaths::FileExists(Folder / TEXT("parts.json")); }

FString ChooseFolder()
{
	BROWSEINFOW Dialog = {};
	Dialog.lpszTitle = L"Choose the folder with your exported models and icons (it has parts.json in it). Without one, parts are plain shapes.";
	Dialog.ulFlags = BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE | BIF_NONEWFOLDERBUTTON;
	PIDLIST_ABSOLUTE Item = SHBrowseForFolderW(&Dialog);
	WCHAR Path[MAX_PATH] = L"";
	if (Item) SHGetPathFromIDListW(Item, Path);
	CoTaskMemFree(Item);
	return Path;
}

/** The same file as in desktop/main.ts. */
FString SettingsFile() { return FPlatformMisc::GetEnvironmentVariable(TEXT("APPDATA")) / TEXT("Blueprint Designer/settings.json"); }

TSharedPtr<FJsonObject> ReadSettings()
{
	FString Text;
	TSharedPtr<FJsonObject> Settings;
	if (FFileHelper::LoadFileToString(Text, *SettingsFile())) FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Settings);
	return Settings;
}
}

FString ChooseModelsFolder()
{
	const FString Folder = ChooseFolder();
	if (!HasModels(Folder)) return FString();
	TSharedPtr<FJsonObject> Settings = ReadSettings();
	if (!Settings)
	{
		// Something in it can't be read, and it may hold settings of the other Blueprint Designer.
		if (FPaths::FileExists(SettingsFile())) IFileManager::Get().Copy(*(SettingsFile() + TEXT(".damaged")), *SettingsFile());
		Settings = MakeShared<FJsonObject>();
	}
	Settings->SetStringField(TEXT("artFolder"), Folder);
	FString Text;
	FJsonSerializer::Serialize(Settings.ToSharedRef(), TJsonWriterFactory<>::Create(&Text));
	FFileHelper::SaveStringToFile(Text, *SettingsFile(), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
	return Folder;
}

FString FindModelsFolder(const FString& Usual)
{
	FString Folder;
	if (const TSharedPtr<FJsonObject> Settings = ReadSettings()) Settings->TryGetStringField(TEXT("artFolder"), Folder);
	if (HasModels(Folder)) return Folder;
	if (HasModels(Usual)) return Usual;
	return FApp::IsUnattended() ? FString() : ChooseModelsFolder();
}
