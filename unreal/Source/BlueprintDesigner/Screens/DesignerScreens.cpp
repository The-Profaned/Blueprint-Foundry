#include "DesignerScreens.h"

#include "AudioDevice.h"
#include "DesignerPawn.h"
#include "DesignerRoom.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "GenericPlatform/GenericPlatformInputDeviceMapper.h"
#include "GameFramework/PlayerController.h"
#include "Input/DragAndDrop.h"
#include "JsonObjectConverter.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/Paths.h"
#include "PartView.h"
#include "PlayKeys.h"
#include "PlaySettings.h"
#include "SBlueprintPieces.h"
#include "SBlueprintScreens.h"
#include "SBuildMenu.h"
#include "SDesignerHud.h"
#include "SDeviceScreen.h"
#include "SElevatorScreen.h"
#include "SKitScreen.h"
#include "SHotbarRing.h"
#include "SPadKeyboard.h"
#include "SMachineScreen.h"
#include "SQuickSearch.h"
#include "SSignScreen.h"
#include "SSplitterScreen.h"
#include "TubeRide.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SDPIScaler.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/SViewport.h"

namespace
{
/** Takes the files that are dropped on it, and is in nobody's way otherwise. */
class SFileDrop : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SFileDrop) {}
		SLATE_DEFAULT_SLOT(FArguments, Content)
		SLATE_ARGUMENT(TFunction<void(const TArray<FString>&)>, OnFiles)
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs)
	{
		OnFiles = InArgs._OnFiles;
		SetVisibility(TAttribute<EVisibility>::CreateLambda([] { return FSlateApplication::Get().IsDragDropping() ? EVisibility::Visible : EVisibility::SelfHitTestInvisible; }));
		ChildSlot [ InArgs._Content.Widget ];
	}
	virtual FReply OnDragOver(const FGeometry& Geometry, const FDragDropEvent& Event) override
	{
		return Files(Event) ? FReply::Handled() : FReply::Unhandled();
	}
	virtual FReply OnDrop(const FGeometry& Geometry, const FDragDropEvent& Event) override
	{
		const TSharedPtr<FExternalDragOperation> Dropped = Files(Event);
		if (!Dropped) return FReply::Unhandled();
		OnFiles(Dropped->GetFiles());
		return FReply::Handled();
	}

private:
	static TSharedPtr<FExternalDragOperation> Files(const FDragDropEvent& Event)
	{
		const TSharedPtr<FExternalDragOperation> Dragged = Event.GetOperationAs<FExternalDragOperation>();
		return Dragged && Dragged->HasFiles() ? Dragged : nullptr;
	}

	TFunction<void(const TArray<FString>&)> OnFiles;
};
}

FDesignerScreens::FDesignerScreens(ADesignerPawn& InPawn) : PlayKeys(MakeShared<FPlayKeys>(*this)), Rumble(InPawn), Sounds(*this), Pawn(&InPawn) {}

FDesignerScreens::~FDesignerScreens()
{
	if (FSlateApplication::IsInitialized()) FSlateApplication::Get().UnregisterInputPreProcessor(PlayKeys);
	if (!Pawn.IsValid()) return;
	Pawn->OnReply.Remove(Listening);
	UGameViewportClient* Viewport = Pawn->GetWorld()->GetGameViewport();
	if (!Viewport) return;
	Viewport->OnWindowCloseRequested().Unbind();
	if (Root) Viewport->RemoveViewportWidgetContent(Root.ToSharedRef());
}

bool FDesignerScreens::HasPlayer() const
{
	return Pawn.IsValid() && Pawn->GetController<APlayerController>();
}

bool FDesignerScreens::HasCursor() const
{
	return Pawn->GetController<APlayerController>()->bShowMouseCursor && !State().bSwitching;
}

const FGeometry& FDesignerScreens::Room() const
{
	return Pawn->GetWorld()->GetGameViewport()->GetGameViewportWidget()->GetTickSpaceGeometry();
}

FHandItem FDesignerScreens::InMenu() const
{
	return Menu->ToPlace();
}

UBuildHands& FDesignerScreens::Hands() const
{
	return Pawn->GetHands();
}

void FDesignerScreens::Start()
{
	Listening = Pawn->OnReply.AddSP(this, &FDesignerScreens::Hear);
	FSlateApplication::Get().RegisterInputPreProcessor(PlayKeys);
	IPlatformInputDeviceMapper::Get().GetOnInputDeviceConnectionChange().AddSP(PlayKeys, &FPlayKeys::Connected);
	FSlateApplication::Get().OnApplicationActivationStateChanged().AddSPLambda(this, [this](bool bActive) { if (!bActive) PlayKeys->LetGo(); });
	FString LooksFolder;
	GConfig->GetString(TEXT("/Script/BlueprintDesigner.PartView"), TEXT("LooksFolder"), LooksFolder, GGameIni);
	Pictures->Learn(Pawn->GetParts().ModelsFolder, Pawn->GetParts().ModelFiles, LooksFolder);

	const TSharedRef<FDesignerScreens> This = AsShared();
	const auto When = [this](TFunction<bool()> IsUp, EVisibility Up) { return TAttribute<EVisibility>::CreateLambda([IsUp = MoveTemp(IsUp), Up] { return IsUp() ? Up : EVisibility::Collapsed; }); };
	const TSharedRef<SOverlay> All = SNew(SOverlay)
		+ SOverlay::Slot()
		[
			SNew(SDesignerHud, This)
			.Visibility(When([this] { return Screen == EScreen::None; }, EVisibility::HitTestInvisible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(Menu, SBuildMenu, This)
			.Visibility(When([this] { return Screen == EScreen::None && IsMenuOpen(); }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(OpenScreen, SOpenScreen, This)
			.Visibility(When([this] { return Screen == EScreen::Open; }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(SetupScreen, SSetupScreen, This)
			.Visibility(When([this] { return Screen == EScreen::Setup; }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(MachineScreen, SMachineScreen, This)
			.Visibility(When([this] { return Screen == EScreen::Machine; }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(SignScreen, SSignScreen, This)
			.Visibility(When([this] { return Screen == EScreen::Sign; }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(SplitterScreen, SSplitterScreen, This)
			.Visibility(When([this] { return Screen == EScreen::Splitter; }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(ElevatorScreen, SElevatorScreen, This)
			.Visibility(When([this] { return Screen == EScreen::Elevator; }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(DeviceScreen, SDeviceScreen, This)
			.Visibility(When([this] { return Screen == EScreen::Device; }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(OptionsScreen, SOptionsScreen, This)
			.Visibility(When([this] { return Screen == EScreen::Options; }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(SearchScreen, SQuickSearch, This)
			.Visibility(When([this] { return Screen == EScreen::Search; }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			SAssignNew(KitScreen, SKitScreen, This)
			.Visibility(When([this] { return Screen == EScreen::Kit; }, EVisibility::Visible))
		]
		+ SOverlay::Slot()
		[
			// Larger than that, it doesn't fit on the screen.
			SNew(SDPIScaler).DPIScale_Lambda([] { return FMath::Min(FPlaySettings::Scale(FPlaySettings::Get().HudSize), 1.45f); })
			.Visibility(When([this] { return PlayKeys->Ring().bOpen; }, EVisibility::HitTestInvisible)) [ SNew(SHotbarRing, This) ]
		]
		+ SOverlay::Slot()
		[
			SNew(SPadKeyboard, This)
			.Visibility(When([this] { return PlayKeys->Keyboard().IsOpen(); }, EVisibility::HitTestInvisible))
		];
	SAssignNew(Root, SFileDrop).OnFiles([this](const TArray<FString>& Files) { Drop(Files); }) [ All ];
	Pawn->GetWorld()->GetGameViewport()->AddViewportWidgetContent(Root.ToSharedRef());
	// Alt+F4, and the cross of the window.
	Pawn->GetWorld()->GetGameViewport()->OnWindowCloseRequested().BindSP(this, &FDesignerScreens::MayClose);

	Pawn->Ask(TEXT("catalog"));
	if (!Pawn->HasBlueprint()) Show(EScreen::Open);
}

void FDesignerScreens::Tick()
{
	const APlayerController* Player = Pawn->GetController<APlayerController>();
	if (!Player) return;
	Rumble.Tick(PlayKeys->IsPad());
	Sounds.Tick();
	if (const double Now = FPlaySettings::Get().Volume; Volume != Now)
	{
		// This also reaches what plays already. The device may not be there yet in the first frames.
		if (FAudioDeviceHandle Device = Pawn->GetWorld()->GetAudioDevice())
		{
			Volume = Now;
			Device->SetTransientPrimaryVolume(Volume / 100);
		}
	}
	const bool bSelecting = Pawn->GetTools().IsSelecting();
	if (Screen == EScreen::None && !IsMenuOpen())
	{
		const bool bLooking = State().Mode == EHands::Look && !bSelecting && !bWasSelecting;
		if (Player->WasInputKeyJustPressed(EKeys::O) || (bLooking && Player->WasInputKeyJustPressed(EKeys::Escape))) Show(EScreen::Open);
		// A new blueprint needs a name before it can be saved.
		else if (Player->WasInputKeyJustPressed(Shortcuts::Save) && Pawn->SavePath.IsEmpty() && !Pawn->IsOpenArea()) Show(EScreen::Setup);
		else if (!Player->bShowMouseCursor && Player->WasInputKeyJustPressed(EKeys::K) && !Pawn->IsOpenArea()) Show(EScreen::Kit);
		// With the cursor on screen, a panel or the wheel of similar parts has the keys.
		else if (!Player->bShowMouseCursor && Player->WasInputKeyJustPressed(EKeys::N))
		{
			SearchScreen->Open();
			Show(EScreen::Search);
		}
		else LookAtMachine();
		if ((!bSelecting || Pawn->GetTools().IsHolding()) && Player->WasInputKeyJustPressed(EKeys::T))
		{
			bHelpHidden = !bHelpHidden;
			Pawn->Message = bHelpHidden ? FPlayKeys::Say(EKeys::T, INVTEXT("The help is hidden. Press {0} to see it again.")).ToString() : FString();
			++Pawn->Messages;
		}
	}
	else bOpenMachine = false;
	// Only once no other answer is due, so this never makes a queue, and nothing older comes after it.
	if (bAskMachine && Pawn->AnswersDue() == 0)
	{
		bAskMachine = false;
		Pawn->Ask(TEXT("machine"), [this](FJsonObject& Request) { Request.SetStringField(TEXT("id"), LookedAt); });
	}
	bWasSelecting = bSelecting;
	// Before the focus, because a screen may open while the wheel is up, and then it gets the mouse.
	ShowWheel(State().bSwitching && Screen == EScreen::None);
	TSharedPtr<SWidget> Front;
	if (Screen == EScreen::Open) Front = OpenScreen;
	else if (Screen == EScreen::Setup) Front = SetupScreen;
	else if (Screen == EScreen::Options) Front = OptionsScreen;
	else if (Screen == EScreen::Machine) Front = MachineScreen;
	else if (Screen == EScreen::Sign) Front = SignScreen;
	else if (Screen == EScreen::Splitter) Front = SplitterScreen;
	else if (Screen == EScreen::Elevator) Front = ElevatorScreen;
	else if (Screen == EScreen::Device) Front = DeviceScreen;
	else if (Screen == EScreen::Search) Front = SearchScreen;
	else if (Screen == EScreen::Kit) Front = KitScreen;
	else if (IsMenuOpen()) Front = Menu;
	Focus(Front);
}

static bool bOpenedByHeldKey = false;

FReply FDesignerScreens::SkipHeldKey(const FGeometry& Geometry, const FCharacterEvent& Event)
{
	bOpenedByHeldKey &= Event.IsRepeat();
	return bOpenedByHeldKey ? FReply::Handled() : FReply::Unhandled();
}

void FDesignerScreens::Show(EScreen Next)
{
	bOpenedByHeldKey = true;
	// Without a blueprint there is no room to go back to.
	if (Next != EScreen::Open && Next != EScreen::Options && !Pawn->HasBlueprint()) return;
	const EScreen Before = Screen;
	Screen = Next;
	if (Next != EScreen::Setup) AfterSave = nullptr;
	if (Next != EScreen::None) Pawn->GetTools().SetSelecting(false);
	if (Next == EScreen::Open) AskWorlds();
	if (Next != EScreen::None && Pawn->HasBlueprint()) AskAbout();
	if (Before == EScreen::Kit && Next != Before) KitScreen->Close();
	if (Next == EScreen::Kit && Next != Before) KitScreen->Open();
}

void FDesignerScreens::Replace(TFunction<void()> Do)
{
	// What is opened now would push aside the work that is being brought back.
	if (Pawn->IsStarting()) return;
	if (!Pawn->HasBlueprint()) return Do();
	if (!Pawn->IsHelperRunning())
	{
		Pawn->Message = TEXT("A part of the designer stopped, so it can't open anything. Quit and start it again: it brings back your unsaved changes.");
		return;
	}
	Waiting = MoveTemp(Do);
	AskAbout();
	// What is known now, or comes in answer to an earlier question, may be older than the last edit.
	AnswersUntilKnown = Pawn->AnswersDue();
}

bool FDesignerScreens::MayClose()
{
	// Without the helper nothing can be saved any more.
	if (!Pawn.IsValid() || !Pawn->HasBlueprint() || !Pawn->IsHelperRunning()) return true;
	ReplaceFromHere([] { FPlatformMisc::RequestExit(false); });
	return false;
}

void FDesignerScreens::ReplaceFromHere(TFunction<void()> Do)
{
	// A field that is still being typed in hands over its words when it loses the keyboard, which has to come before the question.
	if (Screen != EScreen::Open) FSlateApplication::Get().ClearKeyboardFocus(EFocusCause::SetDirectly);
	if (Screen == EScreen::Setup) SetupScreen->Leave(EScreen::Open);
	else Show(EScreen::Open);
	Replace(MoveTemp(Do));
}

void FDesignerScreens::Drop(const TArray<FString>& Files)
{
	// A blueprint is two files, and either stands for both.
	for (const FString& File : Files)
	{
		const FString End = FPaths::GetExtension(File).ToLower();
		if (End == TEXT("sbp") || End == TEXT("sbpcfg")) return ReplaceFromHere([this, Path = FPaths::ChangeExtension(File, TEXT("sbp"))] { Pawn->Open(Path); });
	}
	Pawn->Message = TEXT("Only blueprint files (.sbp) can be opened here.");
}

void FDesignerScreens::LookAtMachine()
{
	const bool bLooking = State().Mode == EHands::Look && !Pawn->GetTools().IsSelecting();
	if (const FString Id = bLooking ? Hands().InReach() : FString(); Id != LookedAt)
	{
		LookedAt = Id;
		Machine = {};
		bAskMachine = !Id.IsEmpty();
		bOpenMachine = false;
	}
	const APlayerController* Player = Pawn->GetController<APlayerController>();
	UTubeRide& Tubes = Pawn->GetParts().GetTubes();
	bAtBranch = bLooking && Tubes.CanSwitch();
	if (bAtBranch && Player->WasInputKeyJustPressed(EKeys::E)) return Tubes.Switch();
	bAtComputer = bLooking && Pawn->HasBlueprint() && Hands().IsInReach(Pawn->GetRoom().GetComputer());
	if (bAtComputer && Player->WasInputKeyJustPressed(EKeys::E)) return Show(EScreen::Setup);
	Button.Reset();
	if (!LookedAt.IsEmpty())
	{
		FVector Eye;
		FRotator View;
		Player->GetPlayerViewPoint(Eye, View);
		Button = Pawn->GetParts().GetDoors().ButtonAt(LookedAt, Eye, View.Vector());
		if (Button && Player->WasInputKeyJustPressed(EKeys::E)) return Pawn->GetParts().GetDoors().Press(*Button);
	}
	if (Machine.CanCopy && Player->WasInputKeyJustPressed(Shortcuts::Copy)) CopySettings();
	if (Machine.CanCopy && Player->WasInputKeyJustPressed(Shortcuts::Paste)) PasteSettings();
	bOpenMachine |= Player->WasInputKeyJustPressed(EKeys::E);
	// What it shows mustn't be from before the last change, such as an undo.
	if (!bOpenMachine || !IsMachineKnown()) return;
	bOpenMachine = false;
	if (!Machine.HasScreen()) return;
	if (const int32 Door = Machine.Door(); Door >= 0)
		return Pawn->Ask(TEXT("options"), [this, Door](FJsonObject& Request)
		{
			Request.SetArrayField(TEXT("ids"), {MakeShared<FJsonValueString>(LookedAt)});
			Request.SetNumberField(TEXT("door"), (Door + 1) % 3);
		});
	if (Machine.RailSwitch.Count > 0) return Pawn->Ask(TEXT("turnSwitch"), [this](FJsonObject& Request) { Request.SetStringField(TEXT("id"), LookedAt); });
	if (Machine.Sign)
	{
		SignScreen->Open();
		return Show(EScreen::Sign);
	}
	Show(Machine.IsMachine() ? EScreen::Machine : Machine.Options || !Machine.Readings.Groups.IsEmpty() ? EScreen::Device : !Machine.Splitter.Outputs.IsEmpty() ? EScreen::Splitter : EScreen::Elevator);
	if (Screen == EScreen::Machine) MachineScreen->Reset();
	else if (Screen == EScreen::Splitter) SplitterScreen->Open();
	else if (Screen == EScreen::Elevator) ElevatorScreen->Open();
	FillMachine();
}

void FDesignerScreens::FillMachine()
{
	if (Screen == EScreen::Machine) MachineScreen->Fill();
	else if (Screen == EScreen::Splitter) SplitterScreen->Fill();
	else if (Screen == EScreen::Elevator) ElevatorScreen->Fill();
	else if (Screen == EScreen::Device) DeviceScreen->Fill();
}

bool FDesignerScreens::IsMachineKnown() const
{
	return !bAskMachine && Pawn->AnswersDue() == 0;
}

void FDesignerScreens::Quit()
{
	if (MayClose()) FPlatformMisc::RequestExit(false);
}

void FDesignerScreens::AskAbout()
{
	Pawn->Ask(TEXT("about"));
}

void FDesignerScreens::AskWorlds()
{
	Pawn->Ask(TEXT("worlds"));
}

void FDesignerScreens::CopySettings()
{
	Pawn->Ask(TEXT("copy"), [this](FJsonObject& Request) { Request.SetStringField(TEXT("id"), LookedAt); });
}

void FDesignerScreens::PasteSettings()
{
	Pawn->Ask(TEXT("paste"), [this](FJsonObject& Request) { Request.SetArrayField(TEXT("ids"), {MakeShared<FJsonValueString>(LookedAt)}); });
}

void FDesignerScreens::Hear(const FJsonObject& Reply)
{
	const bool bKnown = AnswersUntilKnown > 0 && --AnswersUntilKnown == 0;
	const FString Is = Reply.GetStringField(TEXT("is"));
	Rumble.Hear(Reply);
	const auto Read = [&Reply](auto& Into, FSimpleMulticastDelegate& Event)
	{
		Into = {};
		FJsonObjectConverter::JsonObjectToUStruct(MakeShared<FJsonObject>(Reply), &Into);
		Event.Broadcast();
	};
	if (Is == TEXT("catalog"))
	{
		Read(Catalog, OnCatalog);
		// The first in the menu is the plainest one.
		TMap<FString, FString> First;
		for (const FScreenCategory& Category : Catalog.Categories)
			for (const FScreenGroup& Group : Category.Groups)
				for (const FString& Type : Group.Parts)
					if (Pictures->HasPart(Type)) First.FindOrAdd(Catalog.Parts[Type].Material, Type);
		for (const FScreenPaint& Material : Catalog.Materials) MaterialParts.Add(Material.Id, First.FindRef(Material.Name));
	}
	else if (Is == TEXT("worlds"))
	{
		Read(Worlds, OnWorlds);
		// It takes a moment, and changes the categories.
		if (Worlds.Reading) Pawn->GetWorldTimerManager().SetTimer(AskAgain, FTimerDelegate::CreateSP(this, &FDesignerScreens::AskWorlds), 0.5f, false);
	}
	else if (Is == TEXT("about")) Read(About, OnAbout);
	else if (Is == TEXT("quick") || Is == TEXT("beside"))
	{
		WheelMaterial = MaterialBefore = MaterialAfter = FString();
		// The next one of saved blueprints isn't a material.
		if (Is == TEXT("beside")) return;
		Reply.TryGetStringField(TEXT("material"), WheelMaterial);
		Reply.TryGetStringField(TEXT("previous"), MaterialBefore);
		Reply.TryGetStringField(TEXT("next"), MaterialAfter);
	}
	else if (Is == TEXT("machine"))
	{
		// Without a match it is about a part that the player looked at before.
		if (Reply.GetStringField(TEXT("id")) != LookedAt) return;
		// It would put back what the person has changed since.
		if (Screen != EScreen::None && Pawn->AnswersDue() > 0)
		{
			bAskMachine = true;
			return;
		}
		Machine = {};
		FJsonObjectConverter::JsonObjectToUStruct(MakeShared<FJsonObject>(Reply), &Machine);
		const TSharedPtr<FJsonObject>* Its;
		if (Reply.TryGetObjectField(TEXT("sign"), Its)) Machine.Sign = *Its;
		if (Reply.TryGetObjectField(TEXT("options"), Its)) Machine.Options = *Its;
		FillMachine();
	}
	else if (Is == TEXT("copied")) bAskMachine = !LookedAt.IsEmpty();
	else if (Is == TEXT("changed"))
	{
		if (Screen == EScreen::Machine) MachineScreen->Note(Reply);
		bAskMachine = !LookedAt.IsEmpty();
	}
	else if (Is == TEXT("opened"))
	{
		LookedAt.Empty();
		Machine = {};
		bAskMachine = false;
		Show(EScreen::None);
		// This changes nothing while looking around, but the answer has the hotbar.
		Hands().Cancel();
	}
	if ((Is == TEXT("copied") || Is == TEXT("changed")) && Reply.TryGetStringField(TEXT("message"), Pawn->Message)) ++Pawn->Messages;
	if (!bKnown) return;
	const TFunction<void()> Do = MoveTemp(Waiting);
	Waiting = nullptr;
	// The person may have gone back to the room by now.
	if (Screen != EScreen::Open) return;
	if (About.IsChanged || Is != TEXT("about")) OpenScreen->AskFirst(Do);
	else Do();
}

void FDesignerScreens::Focus(const TSharedPtr<SWidget>& Widget)
{
	if (Focused.Pin() == Widget) return;
	Focused = Widget;
	APlayerController* Player = Pawn->GetController<APlayerController>();
	// Keys that are down now would otherwise stay down, because their release goes elsewhere.
	Player->FlushPressedKeys();
	Player->SetShowMouseCursor(Widget.IsValid());
	if (Widget) Player->SetInputMode(FInputModeUIOnly().SetWidgetToFocus(Widget));
	else Player->SetInputMode(FInputModeGameOnly());
}

void FDesignerScreens::ShowWheel(bool bShow)
{
	if (bWheel == bShow) return;
	bWheel = bShow;
	APlayerController* Player = Pawn->GetController<APlayerController>();
	Player->SetShowMouseCursor(bShow);
	if (!bShow) return Player->SetInputMode(FInputModeGameOnly());
	Player->SetInputMode(FInputModeGameAndUI().SetHideCursorDuringCapture(false));
	int32 Width = 0, Height = 0;
	Player->GetViewportSize(Width, Height);
	Player->SetMouseLocation(Width / 2, Height / 2);
}

TSharedRef<SWidget> FDesignerScreens::Picture(const TAttribute<FHandItem>& Item, float Size) const
{
	const auto Half = [&](bool bSecond)
	{
		return SNew(SImage).Image(Ui::Box()).ColorAndOpacity_Lambda([this, Item, bSecond]
		{
			const FPaintColors* Paint = Item.Get().bSwatch ? Pictures->Paint(Item.Get().Id) : nullptr;
			return Paint ? (bSecond ? Paint->Secondary : Paint->Primary) : FLinearColor::Transparent;
		});
	};
	return SNew(SBox).WidthOverride(Size).HeightOverride(Size)
	[
		SNew(SOverlay)
		+ SOverlay::Slot()
		[
			SNew(SImage).Image_Lambda([this, Item, Pixels = Size > 128 ? 256 : 128]
			{
				const FString* Sample = Item.Get().bSwatch ? MaterialParts.Find(Item.Get().Id) : nullptr;
				return Pictures->Part(Sample ? *Sample : Item.Get().Id, Pixels);
			})
		]
		+ SOverlay::Slot()
		[
			SNew(SBox).Visibility_Lambda([Item] { return Item.Get().IsBlueprint() ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
			[
				Pieces::Picture(Pictures, {TAttribute<FString>::CreateLambda([Item] { return Item.Get().Name; }), TAttribute<FString>::CreateLambda([Item] { return Item.Get().Icon; }),
					TAttribute<FLinearColor>::CreateLambda([Item] { return Item.Get().Color; }), {}, {}}, Size)
			]
		]
		+ SOverlay::Slot().Padding(Size * 0.15f)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().FillWidth(2) [ Half(false) ]
			+ SHorizontalBox::Slot().FillWidth(1) [ Half(true) ]
		]
	];
}

bool FDesignerScreens::HasPicture(const FHandItem& Item) const
{
	// It shows a letter without its icon.
	if (Item.IsBlueprint()) return true;
	const FString* Sample = Item.bSwatch ? MaterialParts.Find(Item.Id) : nullptr;
	return Pictures->HasPart(Sample ? *Sample : Item.Id) || (Item.bSwatch && Pictures->Paint(Item.Id));
}

FText FDesignerScreens::NameOf(const FHandItem& Item) const
{
	if (Item.IsBlueprint()) return FText::FromString(Item.Name);
	if (const FScreenPart* Part = Catalog.Parts.Find(Item.Id)) return FText::FromString(Part->Name);
	for (const TArray<FScreenPaint>& Paints : {Catalog.Materials, About.Swatches})
		for (const FScreenPaint& Paint : Paints)
			if (Paint.Id == Item.Id) return FText::FromString(Paint.Name);
	return FText::GetEmpty();
}

TArray<FHandItem> FDesignerScreens::Search(const FString& Typed, bool bPaints) const
{
	const FString Start = Typed.TrimStartAndEnd();
	TArray<FString> Words;
	Start.ParseIntoArrayWS(Words);
	TArray<FHandItem> Found, Others;
	if (Words.IsEmpty()) return Found;
	const auto Try = [&](const FHandItem& Item, const FString& Name, const FString& FullName)
	{
		for (const FString& Word : Words)
			if (!Name.Contains(Word) && !FullName.Contains(Word)) return;
		(Name.StartsWith(Start) ? Found : Others).Add(Item);
	};
	if (bPaints)
	{
		for (const FScreenPaint& Swatch : About.Swatches) Try({Swatch.Id, true}, Swatch.Name, Swatch.Name);
		for (const FScreenPaint& Material : Catalog.Materials) Try({Material.Id, true}, Material.Name, Material.Name);
	}
	else
		for (const FScreenCategory& Shelf : Catalog.Categories)
			for (const FScreenGroup& Group : Shelf.Groups)
				for (const FString& Type : Group.Parts)
					if (const FScreenPart* Part = Catalog.Parts.Find(Type)) Try({Type, false}, Part->Name, Part->FullName);
	Found.Append(Others);
	return Found;
}

const TArray<FKey>& FDesignerScreens::NumberKeys()
{
	static const TArray<FKey> Keys = {EKeys::One, EKeys::Two, EKeys::Three, EKeys::Four, EKeys::Five, EKeys::Six, EKeys::Seven, EKeys::Eight, EKeys::Nine, EKeys::Zero};
	return Keys;
}

int32 FDesignerScreens::SlotOf(const FKey& Key)
{
	return NumberKeys().Find(Key);
}
