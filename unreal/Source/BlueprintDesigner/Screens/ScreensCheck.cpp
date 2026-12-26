#include "ScreensCheck.h"

#include "BuildHands.h"
#include "Camera/CameraComponent.h"
#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Engine/Engine.h"
#include "Framework/Application/SlateApplication.h"
#include "GenericPlatform/GenericPlatformInputDeviceMapper.h"
#include "GameFramework/PlayerController.h"
#include "HAL/PlatformMisc.h"
#include "Layout/ArrangedChildren.h"
#include "Misc/CommandLine.h"
#include "Misc/CoreDelegates.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "PartSolids.h"
#include "PartView.h"
#include "PlayKeys.h"
#include "PlaySettings.h"
#include "PlayerMovement.h"
#include "ProceduralMeshComponent.h"
#include "UnrealClient.h"
#include "Widgets/Input/SEditableText.h"
#include "Widgets/SViewport.h"
#include "Widgets/SWindow.h"
#include "Widgets/Text/SMultiLineEditableText.h"
#include "Widgets/Text/STextBlock.h"

DEFINE_LOG_CATEGORY_STATIC(LogDesignerScreens, Log, All);

namespace
{
TSharedPtr<SWidget> Find(const TSharedRef<SWidget>& In, const FString& Tag)
{
	if (!In->GetVisibility().IsVisible()) return nullptr;
	const FString Mine = In->GetTag().IsNone() ? FString() : In->GetTag().ToString();
	const bool bIsIt = Tag.EndsWith(TEXT("*")) ? Mine.StartsWith(Tag.LeftChop(1)) : Mine == Tag;
	if (bIsIt && !In->GetTickSpaceGeometry().GetAbsoluteSize().IsNearlyZero()) return In;
	FChildren* Children = In->GetChildren();
	for (int32 I = 0; I < Children->Num(); ++I)
		if (const TSharedPtr<SWidget> Found = Find(Children->GetChildAt(I), Tag)) return Found;
	return nullptr;
}

struct FDrawnText
{
	FString Words;
	FSlateRect Place;
};

/**
 * Every text that can be seen, and where. `Seen` is what the scrolling boxes around it leave in sight.
 * What is scrolled out of sight isn't drawn and keeps its last place, so the places are worked out again.
 */
void FindTexts(const TSharedRef<SWidget>& In, const FGeometry& Geometry, FSlateRect Seen, TArray<FDrawnText>& Texts)
{
	if (In->GetClipping() == EWidgetClipping::ClipToBounds || In->GetClipping() == EWidgetClipping::ClipToBoundsAlways) Seen = Seen.IntersectionWith(Geometry.GetLayoutBoundingRect());
	if (const FName Type = In->GetType(); Type == "STextBlock" || Type == "SEditableText" || Type == "SMultiLineEditableText")
	{
		const FText Text = Type == "STextBlock" ? StaticCastSharedRef<STextBlock>(In)->GetText()
			: Type == "SEditableText" ? StaticCastSharedRef<SEditableText>(In)->GetText() : StaticCastSharedRef<SMultiLineEditableText>(In)->GetText();
		// A text with too little room is drawn on past the end of it.
		const FVector2f Size = FVector2f(Geometry.GetLocalSize());
		const FSlateRect Place = Geometry.GetLayoutBoundingRect(FSlateRect(0, 0, Size.X, FMath::Max(Size.Y, In->GetDesiredSize().Y))).IntersectionWith(Seen);
		if (Place.IsValid() && !Place.IsEmpty()) Texts.Add({Text.ToString(), Place});
	}
	FArrangedChildren Children(EVisibility::Visible);
	In->ArrangeChildren(Geometry, Children);
	for (int32 I = 0; I < Children.Num(); ++I) FindTexts(Children[I].Widget, Children[I].Geometry, Seen, Texts);
}

/** What is wrong with the first text that isn't drawn well, or nothing. */
FString FindUntidy(const TSharedRef<SWidget>& In, const FSlateRect& Screen)
{
	// Edges are rounded to whole pixels.
	constexpr float Slack = 2;
	TArray<FDrawnText> Texts;
	FindTexts(In, In->GetTickSpaceGeometry(), FSlateRect(-MAX_flt, -MAX_flt, MAX_flt, MAX_flt), Texts);
	if (Texts.IsEmpty()) return TEXT("there is no text");
	for (int32 I = 0; I < Texts.Num(); ++I)
	{
		const FSlateRect& Place = Texts[I].Place;
		if (Place.Left < Screen.Left - Slack || Place.Top < Screen.Top - Slack || Place.Right > Screen.Right + Slack || Place.Bottom > Screen.Bottom + Slack)
			return FString::Printf(TEXT("\"%s\" is partly off the screen"), *Texts[I].Words);
		for (int32 J = 0; J < I; ++J)
		{
			const FSlateRect& Other = Texts[J].Place;
			if (FMath::Min(Place.Right, Other.Right) - FMath::Max(Place.Left, Other.Left) > Slack && FMath::Min(Place.Bottom, Other.Bottom) - FMath::Max(Place.Top, Other.Top) > Slack)
				return FString::Printf(TEXT("\"%s\" and \"%s\" are drawn over each other"), *Texts[J].Words, *Texts[I].Words);
		}
	}
	return FString();
}

/** Puts the player's eyes at a place, flying, and turns them to another. */
void LookFrom(ADesignerPawn& Pawn, const FVector& Eyes, const FVector& At)
{
	CastChecked<UPlayerMovement>(Pawn.GetMovementComponent())->SetFlying(true);
	Pawn.GetMovementComponent()->StopMovementImmediately();
	Pawn.SetActorLocation(Eyes - Pawn.FindComponentByClass<UCameraComponent>()->GetRelativeLocation());
	Pawn.GetController()->SetControlRotation((At - Eyes).Rotation());
}

/** What the player sees of the part in hand: "Conveyor Belt Mk.1 | Straight | started | valid | 2 | why it isn't blue". */
FString InHand(const ADesignerPawn& Pawn)
{
	const FHandsState& Hands = Pawn.GetHands().Get();
	return FString::Printf(TEXT("%s | %s | %s | %s | %d | %s"), *Hands.Name, Hands.BuildModes.IsValidIndex(Hands.BuildMode) ? *Hands.BuildModes[Hands.BuildMode] : TEXT("-"),
		Hands.bStarted ? TEXT("started") : TEXT("new"), Hands.Hologram == EHologram::Valid ? TEXT("valid") : Hands.Hologram == EHologram::Warning ? TEXT("warning") : TEXT("blocked"),
		Hands.Holograms, *FString::Join(Hands.Issues, TEXT("; ")));
}

struct FScreensCheck
{
	TArray<FString> Lines;
	FString Folder;
	int32 Step = 0;
	float Time = 0;
	/** The step has asked for what it waits for. */
	bool bAsked = false;
	/** How long ago a step failed. The picture of it needs a moment. */
	TOptional<float> Failed;
	FVector2D Pointer = FVector2D::ZeroVector;
	/** Why the step isn't done yet, if that is known. */
	FString Why;
	/** What "down" holds, also for the mouse. */
	FModifierKeysState Modifiers;

	/** Whether the step is done. Otherwise it is tried again in the next frame. */
	bool Do(FDesignerScreens& Screens, const FString& Verb, const FString& Rest);
	bool Key(const FString& Name, bool bDown, bool bUp, bool bRepeat = false);
	void Point(FSlateApplication& Slate, const FVector2D& To);
	void Stick(FSlateApplication& Slate, bool bLeft, const FVector2D& To);
};

bool FScreensCheck::Key(const FString& Name, bool bDown, bool bUp, bool bRepeat)
{
	TArray<FString> Words;
	Name.ParseIntoArray(Words, TEXT("+"));
	const bool bControl = Words.Contains(TEXT("ctrl")), bAlt = Words.Contains(TEXT("alt")), bShift = Words.Contains(TEXT("shift"));
	const FKey Main(*Words.Last());
	if (!Main.IsValid()) return false;
	const auto Held = [&](const FKey& Which, bool bBefore) { return bDown != bUp && Main == Which ? bDown : bBefore; };
	Modifiers = FModifierKeysState(Held(EKeys::LeftShift, Modifiers.IsShiftDown()), false, Held(EKeys::LeftControl, Modifiers.IsControlDown()), false, Held(EKeys::LeftAlt, Modifiers.IsAltDown()), false, false, false, false);
	const FModifierKeysState With(bShift || Modifiers.IsShiftDown(), false, bControl || Modifiers.IsControlDown(), false, bAlt || Modifiers.IsAltDown(), false, false, false, false);
	TArray<FKey> Keys;
	if (bControl) Keys.Add(EKeys::LeftControl);
	if (bAlt) Keys.Add(EKeys::LeftAlt);
	if (bShift) Keys.Add(EKeys::LeftShift);
	Keys.Add(Main);
	FSlateApplication& Slate = FSlateApplication::Get();
	const auto Event = [&With, bRepeat](const FKey& Which)
	{
		const uint32 *Code, *Character;
		FInputKeyManager::Get().GetCodesFromKey(Which, Code, Character);
		return FKeyEvent(Which, With, 0, bRepeat, Character ? *Character : 0, Code ? *Code : 0);
	};
	if (bDown) for (const FKey& Which : Keys) Slate.ProcessKeyDownEvent(Event(Which));
	if (bUp) for (int32 I = Keys.Num() - 1; I >= 0; --I) Slate.ProcessKeyUpEvent(Event(Keys[I]));
	return true;
}

void FScreensCheck::Point(FSlateApplication& Slate, const FVector2D& To)
{
	Slate.SetCursorPos(To);
	Slate.ProcessMouseMoveEvent(FPointerEvent(FSlateApplication::CursorPointerIndex, To, Pointer, {}, EKeys::Invalid, 0, Modifiers));
	Pointer = To;
}

void FScreensCheck::Stick(FSlateApplication& Slate, bool bLeft, const FVector2D& To)
{
	Slate.ProcessAnalogInputEvent(FAnalogInputEvent(bLeft ? EKeys::Gamepad_LeftX : EKeys::Gamepad_RightX, Modifiers, 0, false, 0, 0, To.X));
	Slate.ProcessAnalogInputEvent(FAnalogInputEvent(bLeft ? EKeys::Gamepad_LeftY : EKeys::Gamepad_RightY, Modifiers, 0, false, 0, 0, To.Y));
}

bool FScreensCheck::Do(FDesignerScreens& Screens, const FString& Verb, const FString& Rest)
{
	FSlateApplication& Slate = FSlateApplication::Get();
	const auto Widget = [&](const FString& Tag) { return Find(Screens.GetPawn().GetWorld()->GetGameViewport()->GetGameViewportWidget().ToSharedRef(), Tag); };
	if (Verb == TEXT("wait")) return Time >= FCString::Atof(*Rest);
	if (Verb == TEXT("key")) return Key(Rest, true, true);
	if (Verb == TEXT("down")) return Key(Rest, true, false);
	if (Verb == TEXT("up")) return Key(Rest, false, true);
	// What is held comes again and again, also from a controller.
	if (Verb == TEXT("again"))
	{
		// Windows sends the letter along with its key.
		const bool bDone = Key(Rest, true, false, true);
		if (Rest.Len() == 1) Slate.ProcessKeyCharEvent(FCharacterEvent(FChar::ToLower(Rest[0]), Modifiers, 0, true));
		return bDone;
	}
	if (Verb == TEXT("stick"))
	{
		TArray<FString> Words;
		Rest.ParseIntoArrayWS(Words);
		if (Words.Num() != 3) return false;
		Stick(Slate, Words[0] == TEXT("left"), FVector2D(FCString::Atod(*Words[1]), FCString::Atod(*Words[2])));
		return true;
	}
	// "unplug": as if the controller had lost its connection.
	if (Verb == TEXT("unplug"))
	{
		IPlatformInputDeviceMapper& Mapper = IPlatformInputDeviceMapper::Get();
		Mapper.GetOnInputDeviceConnectionChange().Broadcast(EInputDeviceConnectionState::Disconnected, Mapper.GetPrimaryPlatformUser(), Mapper.GetDefaultInputDevice());
		return true;
	}
	if (Verb == TEXT("steer"))
	{
		const TSharedPtr<SWidget> To = Widget(Rest);
		if (!To) return false;
		const FGeometry& Place = To->GetTickSpaceGeometry();
		const FVector2D Way = FVector2D(Place.GetAbsolutePositionAtCoordinates(FVector2D(0.5, 0.5))) - FVector2D(Slate.GetCursorPos());
		const bool bThere = Way.Size() < Place.GetAbsoluteSize().GetMin() / 3;
		// Slower when it is near, or it goes past.
		const FVector2D Push = bThere ? FVector2D::ZeroVector : Way.GetSafeNormal() * (Way.Size() < 200 ? 0.45 : 1.0);
		Stick(Slate, true, FVector2D(Push.X, -Push.Y));
		Why = TEXT("the cursor still has to go ") + Way.ToString();
		return bThere;
	}
	if (Verb == TEXT("see")) return Widget(Rest).IsValid();
	if (Verb == TEXT("gone")) return !Widget(Rest).IsValid();
	// The helper has answered everything, and the screen shows it.
	if (Verb == TEXT("quiet")) return Screens.IsMachineKnown();
	if (Verb == TEXT("message")) return Screens.GetPawn().Message.Contains(Rest);
	const TSharedPtr<FGenericWindow> Window = Screens.GetPawn().GetWorld()->GetGameViewport()->GetWindow()->GetNativeWindow();
	// As the cross of the window does.
	if (Verb == TEXT("close"))
	{
		Slate.OnWindowClose(Window.ToSharedRef());
		return true;
	}
	// To another window, and back with a click. "caught yes": the mouse belongs to the view.
	if (Verb == TEXT("away") || Verb == TEXT("back"))
	{
		const bool bBack = Verb == TEXT("back");
		Slate.ProcessApplicationActivationEvent(bBack);
		Slate.ProcessWindowActivatedEvent(FWindowActivateEvent(bBack ? FWindowActivateEvent::EA_ActivateByMouse : FWindowActivateEvent::EA_Deactivate, Screens.GetPawn().GetWorld()->GetGameViewport()->GetWindow().ToSharedRef()));
		return true;
	}
	if (Verb == TEXT("caught")) return Screens.GetPawn().GetWorld()->GetGameViewport()->Viewport->HasMouseCapture() == (Rest == TEXT("yes"));
	// "saved Mouse=6.500000": this line is in the check's own file with settings.
	if (Verb == TEXT("saved"))
	{
		FString File;
		TArray<FString> Kept;
		if (!FPlaySettings::AreKept() || !FParse::Value(FCommandLine::Get(), TEXT("GameUserSettingsINI="), File)) return false;
		FFileHelper::LoadFileToStringArray(Kept, *File);
		const FString Name = Rest.Left(Rest.Find(TEXT("=")) + 1);
		const FString* Line = Kept.FindByPredicate([&](const FString& Each) { return Each.StartsWith(Name); });
		Why = Line ? *Line : TEXT("it isn't in the file");
		return Line && Line->Equals(Rest, ESearchCase::CaseSensitive);
	}
	// "chosen X=Ctrl+J Lock=Gamepad_Special_Right": as if a file with settings had said so.
	if (Verb == TEXT("chosen"))
	{
		TArray<FString> Pairs;
		Rest.ParseIntoArrayWS(Pairs);
		for (const FString& Pair : Pairs)
		{
			FString Usual, To;
			if (!Pair.Split(TEXT("="), &Usual, &To)) return false;
			if (FKey(*To).IsGamepadKey()) FPlaySettings::Get().Buttons.Add(FName(*Usual), FKey(*To));
			// Written and read once more, as a check doesn't save its settings.
			else FPlaySettings::Get().Keys.Add(FKey(*Usual), FPlaySettings::ToChord(FPlaySettings::ToWords(FPlaySettings::ToChord(To))));
		}
		FPlayKeys::Mend();
		return true;
	}
	// The program ends before this could be asked again. See OnEnginePreExit below.
	if (Verb == TEXT("exits")) return false;
	// "read Tag=words": whether they are among the words on it. "lacks Tag=words": whether they aren't.
	if (Verb == TEXT("read") || Verb == TEXT("lacks"))
	{
		FString Tag, Words;
		Rest.Split(TEXT("="), &Tag, &Words);
		const TSharedPtr<SWidget> On = Widget(Tag);
		if (!On) return false;
		TArray<FDrawnText> Texts;
		FindTexts(On.ToSharedRef(), On->GetTickSpaceGeometry(), FSlateRect(-MAX_flt, -MAX_flt, MAX_flt, MAX_flt), Texts);
		Why = TEXT("it says: ") + FString::JoinBy(Texts, TEXT(" | "), [](const FDrawnText& Text) { return Text.Words; });
		return Texts.ContainsByPredicate([&Words](const FDrawnText& Text) { return Text.Words.Contains(Words); }) == (Verb == TEXT("read"));
	}
	// "felt Build": what the controller shook for since this was asked before, or None.
	if (Verb == TEXT("felt"))
	{
		static const TCHAR* const Names[] = {TEXT("Build"), TEXT("Rotate"), TEXT("Sample"), TEXT("Dismantle"), TEXT("Apply"), TEXT("Slide")};
		static_assert(UE_ARRAY_COUNT(Names) == int32(ERumble::Count));
		TOptional<ERumble>& Felt = Screens.Rumble.Felt;
		const FString Name = Felt ? Names[int32(*Felt)] : TEXT("None");
		Why = TEXT("it felt ") + Name;
		if (Name != Rest) return false;
		Felt.Reset();
		return true;
	}
	// "heard Play_UI_MainMenu_Click": whether a menu played that since this was asked before. "heard None": nothing at all.
	if (Verb == TEXT("heard"))
	{
		TArray<FString>& Heard = Screens.Sounds.Heard;
		Why = TEXT("it heard ") + FString::Join(Heard, TEXT(", "));
		if (Rest == TEXT("None") ? !Heard.IsEmpty() : !Heard.Contains(Rest)) return false;
		Heard.Reset();
		return true;
	}
	// As Windows does it with files that are dragged from a folder.
	if (Verb == TEXT("drag"))
	{
		const TSharedPtr<SViewport> All = Screens.GetPawn().GetWorld()->GetGameViewport()->GetGameViewportWidget();
		Point(Slate, All->GetTickSpaceGeometry().GetAbsolutePositionAtCoordinates(FVector2D(0.5, 0.5)));
		Slate.OnDragEnterFiles(Window.ToSharedRef(), {Folder / Rest});
		return true;
	}
	if (Verb == TEXT("drop"))
	{
		Slate.OnDragDrop(Window);
		return true;
	}
	// "feet x y z yaw pitch": puts the player's feet there, in cm from the middle of the floor, and turns the head.
	if (Verb == TEXT("feet"))
	{
		TArray<FString> Values;
		Rest.ParseIntoArrayWS(Values);
		if (Values.Num() != 5) return false;
		const auto Number = [&Values](int32 I) { return FCString::Atod(*Values[I]); };
		ADesignerPawn& Player = Screens.GetPawn();
		// Off a belt, which would give its speed along.
		Player.SetBase(static_cast<UPrimitiveComponent*>(nullptr));
		Player.SetActorLocation(FVector(Number(0), Number(1), Number(2) + Player.GetDefaultHalfHeight()));
		Player.GetController()->SetControlRotation(FRotator(Number(4), Number(3), 0));
		return true;
	}
	// "near x y cm": the player stands within that many cm of the place. A fourth number is the height of their feet, to 10 cm or to the fifth number.
	if (Verb == TEXT("near"))
	{
		TArray<FString> Values;
		Rest.ParseIntoArrayWS(Values);
		if (Values.Num() < 3 || Values.Num() > 5) return false;
		const auto Number = [&Values](int32 I) { return FCString::Atod(*Values[I]); };
		const ADesignerPawn& Player = Screens.GetPawn();
		const FVector Feet = Player.GetActorLocation() - FVector(0, 0, Player.GetDefaultHalfHeight());
		Why = TEXT("the player's feet are at ") + Feet.ToCompactString();
		return FVector2D::Distance(FVector2D(Feet), FVector2D(Number(0), Number(1))) <= Number(2) && (Values.Num() == 3 || FMath::Abs(Feet.Z - Number(3)) <= (Values.Num() == 5 ? Number(4) : 10));
	}
	// Puts the player in front of the first part whose id has these words. Fly first, or the player falls.
	if (Verb == TEXT("visit"))
	{
		for (const auto& [Id, Part] : Screens.GetPawn().GetParts().All())
		{
			if (!Id.Contains(Rest) || !Part.Shape) continue;
			const FBoxSphereBounds& Bounds = Part.Shape->Bounds;
			FVector Eye = Bounds.Origin + FVector(-1, -0.3, 0.3).GetSafeNormal() * (Bounds.SphereRadius + 300);
			FVector At = Bounds.Origin;
			// The middle of a part can be empty. Then it is the first spot where the pointer meets the part.
			for (int32 I = 0; I < 125; ++I)
			{
				const auto Side = [](int32 Step) { return (Step % 2 ? 1 : -1) * ((Step + 1) / 2) * 0.4; };
				const FVector Spot = Bounds.Origin + Bounds.BoxExtent * FVector(Side(I / 5 % 5), Side(I / 25), Side(I % 5));
				FHitResult Hit;
				if (!UPartSolids::Trace(*Screens.GetPawn().GetWorld(), Hit, Eye, Spot + (Spot - Eye)) || !Hit.GetComponent() || !Hit.GetComponent()->ComponentHasTag(FName(*Id))) continue;
				At = Spot;
				// Near enough to use it.
				Eye = Hit.ImpactPoint + (Eye - Hit.ImpactPoint).GetClampedToMaxSize(1500);
				break;
			}
			LookFrom(Screens.GetPawn(), Eye, At);
			return true;
		}
		return false;
	}
	if (Verb == TEXT("parts")) return Screens.GetPawn().GetParts().Num() == FCString::Atoi(*Rest);
	if (Verb == TEXT("ghosts")) return Screens.GetPawn().GetParts().Holograms().Num() == FCString::Atoi(*Rest);
	if (Verb == TEXT("look"))
	{
		TArray<FString> Numbers;
		Rest.ParseIntoArray(Numbers, TEXT(" "));
		if (Numbers.Num() != 6) return false;
		const auto At = [&Numbers](int32 I) { return FVector(FCString::Atod(*Numbers[I]), FCString::Atod(*Numbers[I + 1]), FCString::Atod(*Numbers[I + 2])); };
		LookFrom(Screens.GetPawn(), At(0), At(3));
		return true;
	}
	if (Verb == TEXT("take"))
	{
		// The helper needs a moment for its first answer, and a click before that would do nothing.
		if (!bAsked) Screens.GetPawn().GetHands().TakePart(Rest);
		bAsked = true;
		return Screens.State().InHand.Id == Rest;
	}
	if (Verb == TEXT("hands"))
	{
		Why = InHand(Screens.GetPawn());
		if (!Why.MatchesWildcard(Rest)) return false;
		UE_LOG(LogDesignerScreens, Display, TEXT("%s (%d parts, last message: %s)"), *Why, Screens.GetPawn().GetParts().Num(), *Screens.GetPawn().Message);
		return true;
	}
	if (Verb == TEXT("type"))
	{
		for (const TCHAR Character : Rest)
		{
			const FString Name = Character == TEXT(' ') ? TEXT("SpaceBar") : FInputKeyManager::Get().GetKeyFromCodes(INDEX_NONE, FChar::ToUpper(Character)).ToString();
			Key(Name, true, false);
			Slate.ProcessKeyCharEvent(FCharacterEvent(Character, Modifiers, 0, false));
			Key(Name, false, true);
		}
		return true;
	}
	if (Verb == TEXT("shot"))
	{
		FScreenshotRequest::RequestScreenshot(Folder / Rest + TEXT(".png"), true, false);
		return true;
	}

	if (Verb == TEXT("tidy"))
	{
		const TSharedPtr<SWidget> Part = Rest.IsEmpty() ? Screens.GetPawn().GetWorld()->GetGameViewport()->GetGameViewportWidget() : Widget(Rest);
		Why = Part ? FindUntidy(Part.ToSharedRef(), Screens.GetPawn().GetWorld()->GetGameViewport()->GetGameViewportWidget()->GetTickSpaceGeometry().GetLayoutBoundingRect()) : TEXT("it isn't there");
		return Why.IsEmpty();
	}

	// "pull Tag": begins to drag it. "hover" goes on, and "release" lets go.
	if (Verb == TEXT("pull"))
	{
		const TSharedPtr<SWidget> Dragged = Widget(Rest);
		if (!Dragged) return false;
		Point(Slate, Dragged->GetTickSpaceGeometry().GetAbsolutePositionAtCoordinates(FVector2D(0.5, 0.5)));
		Slate.ProcessMouseButtonDownEvent(nullptr, FPointerEvent(FSlateApplication::CursorPointerIndex, Pointer, Pointer, {EKeys::LeftMouseButton}, EKeys::LeftMouseButton, 0, Modifiers));
		Point(Slate, Pointer + FVector2D(24, 24));
		Why = TEXT("it can't be dragged");
		return Slate.IsDragDropping();
	}
	if (Verb == TEXT("release"))
	{
		Slate.ProcessMouseButtonUpEvent(FPointerEvent(FSlateApplication::CursorPointerIndex, Pointer, Pointer, {}, EKeys::LeftMouseButton, 0, Modifiers));
		return true;
	}

	// "slide Tag Key": a key that comes in the middle of dragging, all in one frame.
	if (Verb == TEXT("slide"))
	{
		FString On, Pressed;
		Rest.Split(TEXT(" "), &On, &Pressed);
		const TSharedPtr<SWidget> Slider = Widget(On);
		if (!Slider) return false;
		const auto At = [&Slider](float X) { return Slider->GetTickSpaceGeometry().GetAbsolutePositionAtCoordinates(FVector2D(X, 0.5)); };
		const auto Mouse = [&](const TSet<FKey>& Down) { return FPointerEvent(FSlateApplication::CursorPointerIndex, Pointer, Pointer, Down, EKeys::LeftMouseButton, 0, Modifiers); };
		Point(Slate, At(0.3f));
		Slate.ProcessMouseButtonDownEvent(nullptr, Mouse({EKeys::LeftMouseButton}));
		Point(Slate, At(0.5f));
		Key(Pressed, true, true);
		Point(Slate, At(0.7f));
		Slate.ProcessMouseButtonUpEvent(Mouse({}));
		return true;
	}

	if (!Verb.EndsWith(TEXT("click")) && Verb != TEXT("wheel") && Verb != TEXT("hover")) return Screens.GetPawn().GetHands().Check(Verb, Rest, Folder, Why);

	FString Tag = Rest, Notches;
	if (Verb == TEXT("wheel")) Rest.Split(TEXT(" "), &Tag, &Notches, ESearchCase::CaseSensitive, ESearchDir::FromEnd);
	const TSharedPtr<SWidget> Target = Widget(Tag);
	if (!Target) return false;
	// Without a cursor on screen, moving the mouse would turn the camera.
	if (Screens.GetPawn().GetController<APlayerController>()->bShowMouseCursor) Point(Slate, Target->GetTickSpaceGeometry().GetAbsolutePositionAtCoordinates(FVector2D(0.5, 0.5)));
	if (Verb == TEXT("wheel")) Slate.ProcessMouseWheelOrGestureEvent(FPointerEvent(FSlateApplication::CursorPointerIndex, Pointer, Pointer, {}, EKeys::Invalid, FCString::Atof(*Notches), Modifiers), nullptr);
	if (Verb.EndsWith(TEXT("click")))
	{
		const FKey Button = Verb == TEXT("click") ? EKeys::LeftMouseButton : EKeys::RightMouseButton;
		Slate.ProcessMouseButtonDownEvent(nullptr, FPointerEvent(FSlateApplication::CursorPointerIndex, Pointer, Pointer, {Button}, Button, 0, Modifiers));
		Slate.ProcessMouseButtonUpEvent(FPointerEvent(FSlateApplication::CursorPointerIndex, Pointer, Pointer, {}, Button, 0, Modifiers));
	}
	return true;
}
}

void RunScreensCheck(FDesignerScreens& Screens, float DeltaSeconds)
{
	static TOptional<FScreensCheck> Check = []() -> TOptional<FScreensCheck>
	{
		FString File;
		FScreensCheck Made;
		if (!FParse::Value(FCommandLine::Get(), TEXT("ScreensCheck="), File) || !FFileHelper::LoadFileToStringArray(Made.Lines, *File)) return {};
		Made.Folder = FPaths::GetPath(File);
		// A slow frame slows the game down instead of taking the player too far. With -RealTime, to measure the speed, it doesn't.
		if (!FParse::Param(FCommandLine::Get(), TEXT("RealTime")))
		{
			GEngine->bUseFixedFrameRate = true;
			GEngine->FixedFrameRate = 60;
		}
		FCoreDelegates::OnEnginePreExit.AddLambda([]
		{
			if (Check && Check->Lines.IsValidIndex(Check->Step) && Check->Lines[Check->Step].TrimStartAndEnd() == TEXT("exits"))
				FFileHelper::SaveStringToFile(TEXT("passed"), *(Check->Folder / TEXT("result.txt")));
		});
		return Made;
	}();
	if (!Check) return;

	const auto End = [](bool bWorked)
	{
		UE_LOG(LogDesignerScreens, Display, TEXT("Screens check %s"), bWorked ? TEXT("passed") : TEXT("failed"));
		// The packaged program has no log, and Unreal ends with 0 whatever is asked for.
		FFileHelper::SaveStringToFile(bWorked ? FString(TEXT("passed")) : FString::Printf(TEXT("failed at line %d: %s. %s"), Check->Step + 1, *Check->Lines[Check->Step], *Check->Why), *(Check->Folder / TEXT("result.txt")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
		FPlatformMisc::RequestExitWithStatus(false, bWorked ? 0 : 1);
		Check.Reset();
	};
	Check->Time += DeltaSeconds;
	if (Check->Failed)
	{
		*Check->Failed += DeltaSeconds;
		if (*Check->Failed > 1) End(false);
		return;
	}
	while (Check->Step < Check->Lines.Num())
	{
		const FString Line = Check->Lines[Check->Step].TrimStartAndEnd();
		FString Verb = Line, Rest;
		Line.Split(TEXT(" "), &Verb, &Rest);
		if (!Line.IsEmpty() && !Line.StartsWith(TEXT("#")))
		{
			// Goes on with what is added to the file, to try things out in one run.
			if (Verb == TEXT("more"))
			{
				FFileHelper::LoadFileToStringArray(Check->Lines, *(Check->Folder / TEXT("steps.txt")));
				if (Check->Lines.Num() == Check->Step + 1) return;
			}
			else if (!Check->Do(Screens, Verb, Rest))
			{
				if (Verb == TEXT("wait") || Check->Time < 20) return;
				UE_LOG(LogDesignerScreens, Error, TEXT("Line %d didn't work: %s. %s (last message: %s)"), Check->Step + 1, *Line, *Check->Why, *Screens.GetPawn().Message);
				// What the player would see now often says why.
				FScreenshotRequest::RequestScreenshot(Check->Folder / TEXT("failed.png"), true, false);
				Check->Why += FString::Printf(TEXT(" The last message was: %s"), *Screens.GetPawn().Message);
				Check->Failed = 0;
				return;
			}
			UE_LOG(LogDesignerScreens, Display, TEXT("%s"), *Line);
			++Check->Step;
			Check->Time = 0;
			Check->bAsked = false;
			Check->Why.Empty();
			// One step for each frame, so that the screens and the player see it.
			return;
		}
		++Check->Step;
	}
	End(true);
}
