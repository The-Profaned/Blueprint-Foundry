#include "RecycleBin.h"

#include "Microsoft/COMPointer.h"
#include "Misc/ScopeExit.h"

#include "Windows/AllowWindowsPlatformTypes.h"
#include <shlobj.h>
#include "Windows/HideWindowsPlatformTypes.h"

namespace
{
/** Stops what would delete a file for good, and counts what is in the Recycle Bin. */
class FOnlyToBin final : public IFileOperationProgressSink
{
public:
	int32 Moved = 0;

	virtual HRESULT STDMETHODCALLTYPE PreDeleteItem(DWORD Flags, IShellItem*) override { return Flags & TSF_DELETE_RECYCLE_IF_POSSIBLE ? S_OK : E_ABORT; }
	virtual HRESULT STDMETHODCALLTYPE PostDeleteItem(DWORD, IShellItem*, HRESULT Result, IShellItem* InBin) override
	{
		// Without the item in the bin, the file was deleted for good.
		if (SUCCEEDED(Result) && InBin) ++Moved;
		return S_OK;
	}

	virtual HRESULT STDMETHODCALLTYPE QueryInterface(REFIID Id, void** Out) override
	{
		const bool bIsIt = Id == __uuidof(IUnknown) || Id == __uuidof(IFileOperationProgressSink);
		*Out = bIsIt ? this : nullptr;
		return bIsIt ? S_OK : E_NOINTERFACE;
	}
	// It lives longer than the operation that uses it.
	virtual ULONG STDMETHODCALLTYPE AddRef() override { return 1; }
	virtual ULONG STDMETHODCALLTYPE Release() override { return 1; }

	virtual HRESULT STDMETHODCALLTYPE StartOperations() override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE FinishOperations(HRESULT) override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE PreRenameItem(DWORD, IShellItem*, LPCWSTR) override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE PostRenameItem(DWORD, IShellItem*, LPCWSTR, HRESULT, IShellItem*) override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE PreMoveItem(DWORD, IShellItem*, IShellItem*, LPCWSTR) override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE PostMoveItem(DWORD, IShellItem*, IShellItem*, LPCWSTR, HRESULT, IShellItem*) override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE PreCopyItem(DWORD, IShellItem*, IShellItem*, LPCWSTR) override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE PostCopyItem(DWORD, IShellItem*, IShellItem*, LPCWSTR, HRESULT, IShellItem*) override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE PreNewItem(DWORD, IShellItem*, LPCWSTR) override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE PostNewItem(DWORD, IShellItem*, LPCWSTR, LPCWSTR, DWORD, HRESULT, IShellItem*) override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE UpdateProgress(UINT, UINT) override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE ResetTimer() override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE PauseTimer() override { return S_OK; }
	virtual HRESULT STDMETHODCALLTYPE ResumeTimer() override { return S_OK; }
};
}

bool MoveToRecycleBin(const TArray<FString>& Files)
{
	FOnlyToBin Sink;
	const bool bStarted = SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED));
	ON_SCOPE_EXIT { if (bStarted) CoUninitialize(); };

	TComPtr<IFileOperation> Operation;
	DWORD Cookie = 0;
	if (FAILED(CoCreateInstance(__uuidof(FileOperation), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&Operation)))
		|| FAILED(Operation->SetOperationFlags(FOF_NO_UI | FOF_ALLOWUNDO | FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE))
		|| FAILED(Operation->Advise(&Sink, &Cookie))) return false;
	for (const FString& File : Files)
	{
		TComPtr<IShellItem> Item;
		if (FAILED(SHCreateItemFromParsingName(*File, nullptr, IID_PPV_ARGS(&Item))) || FAILED(Operation->DeleteItem(Item, nullptr))) return false;
	}
	Operation->PerformOperations();
	return Sink.Moved == Files.Num();
}
