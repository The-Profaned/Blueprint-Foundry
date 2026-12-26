#include "Helper.h"

#include "Async/Async.h"
#include "HAL/PlatformProcess.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Policies/CondensedJsonPrintPolicy.h"

namespace
{
/** In bytes. About 1 ms of reading. */
constexpr int32 LongLine = 100000;
}

bool FHelper::Start(const FString& ModelsFolder)
{
	const FString Script = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir() / TEXT("helper/dist/helper.mjs"));
	if (!FPaths::FileExists(Script)) return false;
	if (!FPlatformProcess::CreatePipe(OutputRead, OutputWrite) || !FPlatformProcess::CreatePipe(InputRead, InputWrite, true)) return false;
	// The packaged program brings its own Node.
	const FString Bundled = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir() / TEXT("helper/node.exe"));
	Process = FPlatformProcess::CreateProc(FPaths::FileExists(Bundled) ? *Bundled : TEXT("node"), *FString::Printf(TEXT("\"%s\" \"%s\""), *Script, *ModelsFolder), false, true, true,
		nullptr, 0, nullptr, OutputWrite, InputRead);
	if (!Process.IsValid()) return false;
	// Only the helper reads from it now, so that sending fails instead of waiting forever once the helper is gone.
	FPlatformProcess::ClosePipe(InputRead, nullptr);
	InputRead = nullptr;
	Sender = Async(EAsyncExecution::Thread, [this] { Send(); });
	return true;
}

FHelper::~FHelper()
{
	bClosing = true;
	Wake->Trigger();
	// Sends what still waits, such as a save.
	if (Sender.IsValid()) Sender.Wait();
	// The helper ends by itself once its input closes.
	FPlatformProcess::ClosePipe(InputRead, InputWrite);
	FPlatformProcess::ClosePipe(OutputRead, OutputWrite);
	if (Process.IsValid()) FPlatformProcess::CloseProc(Process);
}

bool FHelper::IsRunning()
{
	return Process.IsValid() && FPlatformProcess::IsProcRunning(Process);
}

void FHelper::Ask(const TSharedRef<FJsonObject>& Request)
{
	FString Line;
	FJsonSerializer::Serialize(Request, TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Line));
	Line += TEXT("\n");
	const FTCHARToUTF8 Bytes(*Line);
	Waiting.Enqueue(TArray<uint8>(reinterpret_cast<const uint8*>(Bytes.Get()), Bytes.Length()));
	Wake->Trigger();
	++Pending;
}

void FHelper::Send()
{
	while (true)
	{
		// Asked before emptying the queue, so that nothing added before closing is missed.
		const bool bLast = bClosing;
		TArray<uint8> Bytes;
		while (Waiting.Dequeue(Bytes))
			// A pipe may take only part of a long line at a time.
			for (int32 Sent = 0; Sent < Bytes.Num();)
			{
				int32 Written = 0;
				if (!FPlatformProcess::WritePipe(InputWrite, Bytes.GetData() + Sent, Bytes.Num() - Sent, &Written) || Written <= 0) return;
				Sent += Written;
			}
		if (bLast) return;
		Wake->Wait();
	}
}

TSharedPtr<FJsonObject> FHelper::Next()
{
	if (Reading.IsValid())
	{
		if (!Reading.IsReady()) return nullptr;
		const TSharedPtr<FJsonObject> Long = Reading.Consume();
		if (Long) --Pending;
		return Long ? Long : Next();
	}
	TArray<uint8> Fresh;
	if (OutputRead && FPlatformProcess::ReadPipeToArray(OutputRead, Fresh)) Buffer.Append(Fresh);
	while (Searched < Buffer.Num() && Buffer[Searched] != '\n') ++Searched;
	if (Searched == Buffer.Num()) return nullptr;

	TArray<uint8> Line(Buffer.GetData(), Searched);
	Buffer.RemoveAt(0, Searched + 1);
	Searched = 0;
	const auto Read = [](const TArray<uint8>& Bytes)
	{
		const FUTF8ToTCHAR Text(reinterpret_cast<const ANSICHAR*>(Bytes.GetData()), Bytes.Num());
		TSharedPtr<FJsonObject> Reply;
		FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(FString(Text.Length(), Text.Get())), Reply);
		return Reply;
	};
	// A change to thousands of parts takes longer than a frame to read. Whatever comes after it waits.
	if (Line.Num() > LongLine)
	{
		Reading = Async(EAsyncExecution::ThreadPool, [Read, Line = MoveTemp(Line)] { return Read(Line); });
		return nullptr;
	}
	const TSharedPtr<FJsonObject> Reply = Read(Line);
	// Anything else on the output is no answer, so it doesn't count as one.
	if (!Reply) return Next();
	--Pending;
	return Reply;
}
