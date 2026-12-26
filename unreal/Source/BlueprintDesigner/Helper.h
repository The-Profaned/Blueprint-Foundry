#pragma once

#include "Async/Future.h"
#include "Containers/Queue.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"

/**
 * The program in unreal/helper, which reads and writes blueprints and knows the building rules.
 * It answers each request with one line of JSON, in order.
 */
class FHelper
{
public:
	~FHelper();

	/** ModelsFolder has the parts.json that says which models make up a part. */
	bool Start(const FString& ModelsFolder);
	bool IsRunning();
	/** Never waits either: a thread of its own sends the requests, because the helper only reads between answers. */
	void Ask(const TSharedRef<FJsonObject>& Request);
	/** The next answer, or null while there is none. Never waits. */
	TSharedPtr<FJsonObject> Next();
	/** Requests that have no answer yet. */
	int32 Pending = 0;

private:
	void Send();

	TQueue<TArray<uint8>> Waiting;
	FEventRef Wake;
	TAtomic<bool> bClosing = false;
	TFuture<void> Sender;
	FProcHandle Process;
	void* OutputRead = nullptr;
	void* OutputWrite = nullptr;
	void* InputRead = nullptr;
	void* InputWrite = nullptr;
	/** Bytes that don't make a whole line yet. A character may be cut in two between reads. */
	TArray<uint8> Buffer;
	/** How much of Buffer is known to have no line end. */
	int32 Searched = 0;
	/** A long answer that another thread is reading. */
	TFuture<TSharedPtr<FJsonObject>> Reading;
};
