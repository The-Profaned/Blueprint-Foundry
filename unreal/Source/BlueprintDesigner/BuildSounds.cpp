#include "BuildSounds.h"

#include "Audio.h"
#include "AudioMixerBlueprintLibrary.h"
#include "Components/AudioComponent.h"
#include "DesignTools.h"
#include "DesignerPawn.h"
#include "EngineUtils.h"
#include "GameFramework/PlayerController.h"
#include "Kismet/GameplayStatics.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "PartView.h"
#include "PlayerMovement.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Sound/SoundWaveProcedural.h"

DEFINE_LOG_CATEGORY_STATIC(LogDesignerSounds, Log, All);

namespace
{
/** Seconds from one foot to the next, and the speed for that. From the game's animations BuildGunRunFwd_01, BuildGunSprint_01, CrouchRunFwd_01 and LadderClimpup_01. */
struct FPace
{
	double Step, Speed;
};
constexpr FPace Walks{0.7333 / 2, 500}, Sprints{0.6 / 2, 900}, Crouches{0.8 / 2, 240}, Climbs{0.5333 / 2, 500};
/** A hologram that moves freely changes its place all the time, which is no snap. In seconds. */
constexpr double Rest = 0.1;
/** The helper's answer to a key comes within this many seconds. */
constexpr double Soon = 0.5;
constexpr float HumFade = 0.2f;
/** How many kinds of parts are heard when many are built at once. */
constexpr int32 MostAtOnce = 4;

/** Second-order low or high pass, over the samples of one sound. */
void Filter(FSoundData& Data, double Hz, bool bHigh)
{
	const double W = 2 * UE_DOUBLE_PI * FMath::Min(Hz, Data.Rate * 0.45) / Data.Rate, Cos = FMath::Cos(W), Alpha = FMath::Sin(W) * UE_DOUBLE_INV_SQRT_2;
	const double Scale = 1 / (1 + Alpha), B1 = (bHigh ? -(1 + Cos) : 1 - Cos) * Scale, B0 = FMath::Abs(B1) / 2, A1 = -2 * Cos * Scale, A2 = (1 - Alpha) * Scale;
	int16* Samples = reinterpret_cast<int16*>(Data.Bytes.GetData());
	const int32 Count = Data.Bytes.Num() / 2;
	for (int32 Channel = 0; Channel < Data.Channels; ++Channel)
	{
		double X1 = 0, X2 = 0, Y1 = 0, Y2 = 0;
		for (int32 I = Channel; I < Count; I += Data.Channels)
		{
			const double X = Samples[I], Y = B0 * X + B1 * X1 + B0 * X2 - A1 * Y1 - A2 * Y2;
			X2 = X1, X1 = X, Y2 = Y1, Y1 = Y;
			Samples[I] = int16(FMath::Clamp(Y, -32768.0, 32767.0));
		}
	}
}

double NumberOr(const FJsonObject& From, const TCHAR* Name, double Usual = 0)
{
	From.TryGetNumberField(Name, Usual);
	return Usual;
}

double InRange(const FJsonObject& From, const TCHAR* Name)
{
	const TArray<TSharedPtr<FJsonValue>>* Ends;
	return From.TryGetArrayField(Name, Ends) && Ends->Num() == 2 ? FMath::FRandRange((*Ends)[0]->AsNumber(), (*Ends)[1]->AsNumber()) : 0;
}

/** The items of a node that plays one of them after another, or null. */
const TArray<TSharedPtr<FJsonValue>>* ListOf(const FJsonObject& Node)
{
	const TArray<TSharedPtr<FJsonValue>>* List = nullptr;
	if (!Node.TryGetArrayField(TEXT("random"), List)) Node.TryGetArrayField(TEXT("sequence"), List);
	return List && !List->IsEmpty() ? List : nullptr;
}

TArray<int32> OrderOf(const FJsonObject& Node)
{
	TArray<int32> Order;
	for (int32 I = 0; I < ListOf(Node)->Num(); ++I) Order.Add(I);
	if (Node.HasField(TEXT("random")))
		for (int32 I = Order.Num() - 1; I > 0; --I) Order.Swap(I, FMath::RandRange(0, I));
	return Order;
}
}

/** With -SoundsTo=<file>.wav, what is heard goes there too. With -DeterministicAudio as well, that is all it does, and nothing is heard. */
static FString RecordTo()
{
	FString File;
	FParse::Value(FCommandLine::Get(), TEXT("SoundsTo="), File);
	return File;
}

void UBuildSounds::Deinitialize()
{
	if (const FString File = RecordTo(); !File.IsEmpty() && Events)
		UAudioMixerBlueprintLibrary::StopRecordingOutputToAnyPath(this, EAudioRecordingExportType::WavFile, FPaths::GetBaseFilename(File), FPaths::GetPath(File));
	Super::Deinitialize();
}

TStatId UBuildSounds::GetStatId() const { RETURN_QUICK_DECLARE_CYCLE_STAT(UBuildSounds, STATGROUP_Tickables); }

void UBuildSounds::Open(ADesignerPawn& Player)
{
	Pawn = &Player;
	Folder = Player.GetParts().LooksFolder / TEXT("sounds");
	FString Text;
	TSharedPtr<FJsonObject> All;
	const TSharedPtr<FJsonObject>*One = nullptr, *Two = nullptr, *Three = nullptr;
	if (!FFileHelper::LoadFileToString(Text, *(Folder / TEXT("sounds.json"))) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), All) || !All
		|| !All->TryGetObjectField(TEXT("events"), One) || !All->TryGetObjectField(TEXT("built"), Two) || !All->TryGetObjectField(TEXT("surfaces"), Three))
	{
		UE_LOG(LogDesignerSounds, Log, TEXT("There are no sounds in %s"), *Folder);
		return;
	}
	Events = *One;
	Built = *Two;
	Surfaces = *Three;
	Player.OnReply.AddUObject(this, &UBuildSounds::Hear);
	if (!RecordTo().IsEmpty()) UAudioMixerBlueprintLibrary::StartRecordingOutput(this, 60);
	UE_LOG(LogDesignerSounds, Log, TEXT("%d kinds of sounds from %s"), Events->Values.Num(), *Folder);
}

void UBuildSounds::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!Pawn.IsValid())
	{
		TActorIterator<ADesignerPawn> Found(GetWorld());
		if (Found && Found->HasActorBegunPlay()) Open(**Found);
		return;
	}
	if (!Events || !Pawn->GetController<APlayerController>()) return;
	ListenToHands();
	ListenToFeet(DeltaSeconds);

	const double Now = GetWorld()->GetTimeSeconds();
	for (int32 I = Waiting.Num() - 1; I >= 0; --I)
		if (Waiting[I].At <= Now)
		{
			FNext Next = MoveTemp(Waiting[I]);
			Waiting.RemoveAt(I);
			if (Next.Order.IsEmpty()) Begin(Next.Node, Next.Tone, Next.Start, Next.Fade);
			else GoOn(MoveTemp(Next));
		}
	for (int32 I = Voices.Num() - 1; I >= 0; --I)
	{
		FVoice& Voice = Voices[I];
		if (Now >= Voice.Ends)
		{
			// These never end by themselves.
			if (Voice.Player) Voice.Player->Stop();
			Voices.RemoveAt(I);
		}
		// Half a second ahead, so that a slow frame isn't heard.
		else if (Voice.Loop && Voice.Player)
			while (Voice.Wave->GetAvailableAudioByteCount() < Voice.Loop->Rate * Voice.Loop->Channels) Voice.Wave->QueueAudio(Voice.Loop->Bytes.GetData(), Voice.Loop->Bytes.Num());
	}
}

void UBuildSounds::Hear(const FJsonObject& Reply)
{
	FString Is;
	Reply.TryGetStringField(TEXT("is"), Is);
	const TArray<TSharedPtr<FJsonValue>>* Ghosts;
	if (Is == TEXT("carried") && Reply.TryGetArrayField(TEXT("ghosts"), Ghosts))
	{
		Carried.Empty();
		if (!Ghosts->IsEmpty())
			for (const TSharedPtr<FJsonValue>& One : (*Ghosts)[0]->AsObject()->GetArrayField(TEXT("at"))) Carried += FString::Printf(TEXT("%.1f "), One->AsNumber());
	}
	if (Is == TEXT("opened")) Types.Empty();
	else if (Is != TEXT("changed")) return;
	// What changed its looks is both removed and added.
	TSet<FName> Gone;
	for (const TSharedPtr<FJsonValue>& Id : Reply.GetArrayField(TEXT("removed")))
	{
		Gone.Add(FName(*Id->AsString()));
		Types.Remove(FName(*Id->AsString()));
	}
	TSet<FString> Heard;
	bool bSame = false;
	for (const TSharedPtr<FJsonValue>& Value : Reply.GetArrayField(TEXT("added")))
	{
		const FName Id(*Value->AsObject()->GetStringField(TEXT("id")));
		FString Type = Value->AsObject()->GetStringField(TEXT("type"));
		Type = FPaths::GetExtension(Type);
		Types.Add(Id, Type);
		if (Gone.Remove(Id) > 0)
		{
			bSame = true;
			continue;
		}
		FString Event = TEXT("Play_F_Construction_ConveyorHub");
		Built->TryGetStringField(Type, Event);
		Heard.Add(Event);
	}
	if (Is == TEXT("opened")) return;
	bChanged = true;
	// Many parts at once are heard as one, or they would only be louder.
	int32 Count = 0;
	for (const FString& Event : Heard)
		if (Count++ < MostAtOnce) Play(*Event);
	if (Heard.IsEmpty() && !Gone.IsEmpty()) Play(TEXT("Play_UI_Dismantle_M"));
	else if (Heard.IsEmpty() && bSame && Pawn->GetHands().Get().Mode == EHands::Customize) Play(TEXT("Play_UI_BuildGun_Zoop"));
}

FHandsState UBuildSounds::Hands()
{
	// What was in hand stays there when the helper stops, but nothing can be done with it.
	if (!Pawn->IsHelperRunning()) return {};
	FHandsState Now = Pawn->GetHands().Get();
	const UDesignTools& Tools = Pawn->GetTools();
	if (!Tools.IsCarrying())
	{
		Carried.Empty();
		return Now;
	}
	// A saved blueprint, or parts that are being moved, are in hand like a part.
	Now.Mode = EHands::Build;
	Now.InHand = Tools.Held();
	Now.BuildMode = Tools.HeldMode();
	Now.Place = Carried;
	Now.Holograms = Carried.IsEmpty() ? 0 : 1;
	return Now;
}

/** Which sound goes with what is from the game's own BP_BuildGunStateBuild, -Dismantle and -Paint, BP_FactorySettings and BPW_Build_QuickSwitch. */
void UBuildSounds::ListenToHands()
{
	const FHandsState Is = Hands();
	const APlayerController& Player = *Pawn->GetController<APlayerController>();
	const double Now = GetWorld()->GetTimeSeconds();
	const bool bBuilds = Is.Mode == EHands::Build, bBuilt = Was.Mode == EHands::Build, bWheel = Player.GetInputAnalogKeyState(EKeys::MouseWheelAxis) != 0;
	if (Player.WasInputKeyJustPressed(EKeys::MiddleMouseButton)) Sampled = Now;
	if (Player.WasInputKeyJustPressed(EKeys::E) && (bBuilds || Is.Mode == EHands::Customize)) Tapped = Now;
	if (bWheel) Turned = Now;

	if (Is.InHand.Id != Was.InHand.Id && !Is.InHand.IsEmpty())
	{
		if (Now - Sampled < Soon) Play(TEXT("Play_UI_CloneBuilding"));
		else if (Now - Tapped < Soon) Play(TEXT("Play_UI_BuildGun_SwitchCategory"));
		Sampled = Tapped = -1;
	}
	else if (bBuilds && bBuilt)
	{
		if (Is.BuildMode != Was.BuildMode) Play(TEXT("Play_UI_BuildGun_SwitchState"));
		if (Is.bStarted && !Was.bStarted) Play(TEXT("Play_UI_Hologram_HalfPlaced"));
		else if (!Is.bStarted && Was.bStarted && !bChanged) Play(TEXT("Play_UI_Hologram_Cancel"));
		if (Is.Holograms != Was.Holograms && Is.Holograms > 0 && Was.Holograms > 0 && Is.bStarted)
		{
			if (Now - Zooped > Rest) Play(TEXT("Play_UI_Hologram_Snap_Zoop"));
			Zooped = Now;
		}
		else if (Is.Place != Was.Place && !Was.Place.IsEmpty() && !Is.Place.IsEmpty() && !bChanged && Now - Turned > Rest && Now - PlaceSince > Rest) Play(TEXT("Play_UI_Hologram_Snap"));
	}
	if (Is.Place != Was.Place) PlaceSince = Now;
	if (bWheel && Is.bSwitching) Play(TEXT("Play_UI_BuildGun_FastSwap"));
	else if (bWheel && bBuilds && Is.Holograms > 0 && !Player.IsInputKeyDown(EKeys::LeftAlt)) Play(TEXT("Play_UI_BuildGun_RotateHolo"));
	// The hands are also empty for a moment on the way from one thing to another.
	if (Is.Mode != EHands::Look) Emptied = -1;
	else if (Was.Mode != EHands::Look) Emptied = Now;
	else if (Emptied >= 0 && Now - Emptied > Rest)
	{
		Play(TEXT("Play_UI_BuildMenu_Close"));
		Emptied = -1;
	}

	if (Is.HoldProgress > 0 && Was.HoldProgress <= 0) Play(TEXT("Play_Dismantle_Bleeps_Stereo"));
	if (Is.HoldProgress <= 0 && Was.HoldProgress > 0)
	{
		Play(TEXT("Stop_Dismantle_Bleeps_Stereo"));
		// Held to the end, the button is still down.
		if (!Player.IsInputKeyDown(EKeys::LeftMouseButton)) Play(TEXT("Play_Dismantle_Bleeps_Cancel"));
	}

	const FString Points = Is.Mode == EHands::Customize ? Pawn->GetHands().InReach() : FString();
	if (Points != Near && !Points.IsEmpty()) Play(TEXT("Play_UI_BuildGun_Customizer_Snap"));
	Near = Points;

	const TCHAR* Hum = TEXT("Play_BuildEffect_Hologram_Loop");
	if (const bool bHum = bBuilds && Is.Holograms > 0; bHum != bHums)
	{
		bHums = bHum;
		const TArray<TSharedPtr<FJsonValue>>* Starts;
		if (bHum) Play(Hum);
		// The game has no event for its end.
		else if (Events->TryGetArrayField(Hum, Starts))
			for (const TSharedPtr<FJsonValue>& Start : *Starts) Stop(int64(NumberOr(*Start->AsObject(), TEXT("id"))), HumFade);
	}
	Was = Is;
	bChanged = false;
}

FString UBuildSounds::Surface() const
{
	// The room's floor is metal, and so are ladders.
	FString Name = TEXT("Metal");
	const UPrimitiveComponent* Floor = Pawn->GetCharacterMovement()->CurrentFloor.HitResult.GetComponent();
	// The land around the designer, from DesignerRoom.cpp. A tag would make it look like a part.
	if (Floor && Floor->GetFName() == TEXT("Grass")) return TEXT("Grass");
	if (!Floor || Floor->ComponentTags.IsEmpty()) return Name;
	if (const FString* Type = Types.Find(Floor->ComponentTags[0])) Surfaces->TryGetStringField(*Type, Name);
	return Name;
}

void UBuildSounds::ListenToFeet(float DeltaSeconds)
{
	const UPlayerMovement& Movement = *CastChecked<UPlayerMovement>(Pawn->GetCharacterMovement());
	const bool bGround = Movement.IsMovingOnGround(), bLadder = Movement.MovementMode == MOVE_Custom, bSlides = Movement.IsSliding();
	bSprints = Movement.Velocity.Size2D() > (Walks.Speed + Sprints.Speed) / 2;
	if (WasMoving != Movement.MovementMode)
	{
		// Being put on the floor isn't a landing.
		if (bGround && WasMoving == MOVE_Falling && InAir > Rest) Play(TEXT("Play_FootStep_Land_SwitchEvent"));
		// Walking off an edge isn't a jump.
		if (Movement.IsFalling() && WasMoving == MOVE_Walking && Movement.Velocity.Z > 0) Play(bWasSliding ? TEXT("Play_P_JumpSlide") : TEXT("Play_P_Jump"));
		Stride = 0;
	}
	InAir = Movement.IsFalling() ? InAir + DeltaSeconds : 0;
	WasMoving = Movement.MovementMode;
	bWasSliding = bSlides;

	// A belt that carries the player isn't walking.
	const double Speed = Movement.Velocity.Size();
	if ((!bGround && !bLadder) || bSlides || Speed < 10)
	{
		// The first foot comes down sooner than halfway into a step.
		Stride = 0.4;
		return;
	}
	const FPace Pace = bLadder ? Climbs : Movement.IsCrouching() ? Crouches : bSprints ? Sprints : Walks;
	Stride += DeltaSeconds / Pace.Step * FMath::Clamp(Speed / Pace.Speed, 0.3, 1.5);
	if (Stride < 1) return;
	Stride = FMath::Fmod(Stride, 1);
	Play(TEXT("Play_FootStep_SwitchEvent"));
}

void UBuildSounds::Play(const TCHAR* Event, double Number)
{
	const TArray<TSharedPtr<FJsonValue>>* Starts;
	if (!Events || !Events->TryGetArrayField(Event, Starts)) return;
	UE_LOG(LogDesignerSounds, Verbose, TEXT("%s"), Event);
	for (const TSharedPtr<FJsonValue>& Value : *Starts)
	{
		const FJsonObject& One = *Value->AsObject();
		const float Fade = NumberOr(One, TEXT("fade")) / 1000;
		if (One.HasField(TEXT("stop")))
		{
			Stop(int64(NumberOr(One, TEXT("stop"))), Fade);
			continue;
		}
		FTone Tone{NumberOr(One, TEXT("db")), NumberOr(One, TEXT("cents"))};
		Tone.Number = Number;
		const int64 Start = int64(NumberOr(One, TEXT("id")));
		const TSharedPtr<FJsonObject> Node = One.GetObjectField(TEXT("start"));
		if (const double Delay = NumberOr(One, TEXT("delay")) / 1000; Delay > 0) Waiting.Add({GetWorld()->GetTimeSeconds() + Delay, Node, Tone, Start, Fade});
		else Begin(Node, Tone, Start, Fade);
	}
}

double UBuildSounds::Begin(const TSharedPtr<FJsonObject>& Node, FTone Tone, int64 Start, float Fade)
{
	Tone.Db += NumberOr(*Node, TEXT("db")) + InRange(*Node, TEXT("dbRange"));
	Tone.Cents += NumberOr(*Node, TEXT("cents")) + InRange(*Node, TEXT("centsRange"));
	Tone.LowPass += NumberOr(*Node, TEXT("lowPass"));
	Tone.HighPass += NumberOr(*Node, TEXT("highPass"));

	if (const double Id = NumberOr(*Node, TEXT("play")); Id > 0) return PlayData(int64(Id), Tone, Node->HasField(TEXT("loop")), Start, Fade);
	if (const TArray<TSharedPtr<FJsonValue>>* All; Node->TryGetArrayField(TEXT("all"), All))
	{
		double Longest = 0;
		for (const TSharedPtr<FJsonValue>& One : *All) Longest = FMath::Max(Longest, Begin(One->AsObject(), Tone, Start, Fade));
		return Longest;
	}
	if (FString On; Node->TryGetStringField(TEXT("switch"), On))
	{
		const TSharedPtr<FJsonObject> Cases = Node->GetObjectField(TEXT("cases"));
		FString Case = On == TEXT("surface") ? Surface() : On == TEXT("speed") ? (bSprints ? TEXT("Sprinting") : TEXT("Walking")) : FString();
		if (const TArray<TSharedPtr<FJsonValue>>* Limits; Tone.Number >= 0 && Node->TryGetArrayField(TEXT("limits"), Limits))
			for (const TSharedPtr<FJsonValue>& Limit : *Limits)
				if (Tone.Number >= Limit->AsArray()[0]->AsNumber()) Case = Limit->AsArray()[1]->AsString();
		const TSharedPtr<FJsonObject>* Chosen;
		if (Cases->TryGetObjectField(Case, Chosen) || Cases->TryGetObjectField(Node->GetStringField(TEXT("otherwise")), Chosen)) return Begin(*Chosen, Tone, Start, Fade);
		return 0;
	}
	const TArray<TSharedPtr<FJsonValue>>* List = ListOf(*Node);
	if (!List) return 0;
	if (Node->HasField(TEXT("continues")))
	{
		const int32 Times = NumberOr(*Node, TEXT("times"));
		GoOn({0, Node, Tone, Start, Fade, OrderOf(*Node), 0, Times == 0 ? -1 : Times - 1});
		return 0;
	}
	int32& Pick = Last.FindOrAdd(Node.Get(), INDEX_NONE);
	if (!Node->HasField(TEXT("random")) || List->Num() == 1) Pick = (Pick + 1) % List->Num();
	else if (Pick == INDEX_NONE) Pick = FMath::RandRange(0, List->Num() - 1);
	else Pick = (Pick + FMath::RandRange(1, List->Num() - 1)) % List->Num();
	return Begin((*List)[Pick]->AsObject(), Tone, Start, Fade);
}

void UBuildSounds::GoOn(FNext Next)
{
	const double Length = Begin((*ListOf(*Next.Node))[Next.Order[Next.Step]]->AsObject(), Next.Tone, Next.Start, Next.Fade);
	if (++Next.Step == Next.Order.Num())
	{
		if (Next.Times == 0) return;
		if (Next.Times > 0) --Next.Times;
		Next.Order = OrderOf(*Next.Node);
		Next.Step = 0;
	}
	// Never at once, or a list of sounds that aren't there would go on for ever in one frame.
	Next.At = GetWorld()->GetTimeSeconds() + FMath::Max(0.02, Length + NumberOr(*Next.Node, TEXT("gap")) / 1000);
	Next.Fade = 0;
	Waiting.Add(MoveTemp(Next));
}

TSharedPtr<FSoundData> UBuildSounds::Load(int64 Id, double LowPass, double HighPass)
{
	const FString Name = FString::Printf(TEXT("%lld %.0f %.0f"), Id, LowPass, HighPass);
	if (const TSharedPtr<FSoundData>* Known = Loaded.Find(Name)) return *Known;
	TSharedPtr<FSoundData>& Data = Loaded.Add(Name);
	TArray<uint8> File;
	FWaveModInfo Info;
	if (!FFileHelper::LoadFileToArray(File, *(Folder / FString::Printf(TEXT("%lld.wav"), Id))) || !Info.ReadWaveInfo(File.GetData(), File.Num())
		|| *Info.pBitsPerSample != 16 || *Info.pChannels < 1 || *Info.pChannels > 2 || *Info.pSamplesPerSec == 0 || Info.SampleDataSize < 4)
	{
		UE_LOG(LogDesignerSounds, Warning, TEXT("The sound %lld couldn't be read"), Id);
		return nullptr;
	}
	Data = MakeShared<FSoundData>();
	Data->Bytes.Append(Info.SampleDataStart, Info.SampleDataSize / 4 * 4);
	Data->Rate = *Info.pSamplesPerSec;
	Data->Channels = *Info.pChannels;
	// shortcut: the game's filters go from 0 to 100, and what that is in Hz is a guess. Put its real table here when one is found.
	if (LowPass > 0) Filter(*Data, 20000 * FMath::Pow(10, -LowPass / 50), false);
	if (HighPass > 0) Filter(*Data, 20 * FMath::Pow(1000, HighPass / 100), true);
	return Data;
}

double UBuildSounds::PlayData(int64 Id, const FTone& Tone, bool bLoop, int64 Start, float Fade)
{
	const TSharedPtr<FSoundData> Data = Load(Id, Tone.LowPass, Tone.HighPass);
	if (!Data) return 0;
	USoundWaveProcedural* Wave = NewObject<USoundWaveProcedural>(this);
	Wave->SetSampleRate(Data->Rate);
	Wave->NumChannels = Data->Channels;
	Wave->Duration = INDEFINITELY_LOOPING_DURATION;
	Wave->SoundGroup = SOUNDGROUP_Effects;
	Wave->bLooping = false;
	Wave->QueueAudio(Data->Bytes.GetData(), Data->Bytes.Num());
	const float Pitch = FMath::Pow(2, Tone.Cents / 1200);
	const double Seconds = Data->Seconds() / Pitch;
	// shortcut: as loud from everywhere, though the game's building sounds come from the part. Give them a place when far parts can be built.
	// Without a sound card there is no player, and the rest goes on as if there were.
	UAudioComponent* Player = UGameplayStatics::CreateSound2D(this, Wave, FMath::Pow(10, Tone.Db / 20), Pitch, 0, nullptr, false, false);
	if (Player) Player->FadeIn(Fade);
	Voices.Add({Player, Wave, bLoop ? Data : nullptr, Start, bLoop ? TNumericLimits<double>::Max() : GetWorld()->GetTimeSeconds() + Seconds + 0.1});
	return Seconds;
}

void UBuildSounds::Stop(int64 Start, float Fade)
{
	Waiting.RemoveAll([Start](const FNext& Next) { return Next.Start == Start; });
	for (FVoice& Voice : Voices)
		if (Voice.Start == Start)
		{
			if (Voice.Player) Voice.Player->FadeOut(Fade, 0);
			Voice.Ends = FMath::Min(Voice.Ends, GetWorld()->GetTimeSeconds() + Fade + 0.1);
		}
}
