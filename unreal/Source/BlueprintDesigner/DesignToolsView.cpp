#include "DesignTools.h"

#include "Camera/CameraComponent.h"
#include "Components/CapsuleComponent.h"
#include "Components/PrimitiveComponent.h"
#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "PartView.h"
#include "ProceduralMeshComponent.h"

// Bringing parts into view, however closely they are built in. Distances are in cm.
// Named, and never opened with "using", because Unreal compiles several files as one.
namespace DesignToolsView
{
/** Parts smaller than this are looked at from as far as one of this size. */
constexpr double LeastSize = 300;
/** At this many times their size, a ball around the parts fits between the top and the bottom of a wide screen. */
constexpr double Fits = 2.1;
constexpr int32 MostCorners = 8;
/** A part is well seen with this much of it in sight. */
constexpr double WellSeen = 0.5;

struct FEdge
{
	FVector From, To;
	/** Of the first triangle that has it. */
	FVector Normal;
	bool bSharp = true;
};
}

bool UDesignTools::ShowPart(const FString& Id)
{
	if (!Host || !Types.Contains(Id)) return false;
	SetSelecting(true);
	Select({Id});
	BringIntoView();
	return true;
}

/** Points all over the selected parts, their middle first. Empty without any. */
TArray<FVector> UDesignTools::SightPoints() const
{
	FBox Box(ForceInit);
	// Each corner once, though several triangles have it.
	TSet<FVector> Corners;
	for (const FString& Id : Selected)
	{
		const FShownPart* Part = Host->PartsOnScreen().All().Find(Id);
		if (!Part || !Part->Shape) continue;
		Box += Part->Shape->Bounds.GetBox();
		const FTransform At = Part->Shape->GetComponentTransform();
		if (const FProcMeshSection* Section = Part->Shape->GetProcMeshSection(0))
			for (const FProcMeshVertex& Vertex : Section->ProcVertexBuffer) Corners.Add(At.TransformPosition(Vertex.Position));
	}
	TArray<FVector> Points;
	if (!Box.IsValid) return Points;
	const FVector Middle = Box.GetCenter();
	Points.Add(Middle);
	const int32 Step = FMath::Max(1, FMath::DivideAndRoundUp(Corners.Num(), DesignToolsView::MostCorners));
	int32 Next = 0;
	for (const FVector& Outer : Corners)
	{
		if (Next++ % Step != 0) continue;
		// Not quite at the edge, which often touches the next part.
		Points.Add(Middle + (Outer - Middle) * 0.95);
		Points.Add(Middle + (Outer - Middle) * 0.5);
	}
	return Points;
}

/** Adds the parts between the eye and a point, the nearest first, until Found has Most of them. */
void UDesignTools::FindBlockers(const FVector& Eye, const FVector& At, int32 Most, TSet<FString>& Found) const
{
	// All of them at once, because this is asked thousands of times.
	TArray<FHitResult> Hits;
	GetWorld()->LineTraceMultiByObjectType(Hits, Eye, At, FCollisionObjectQueryParams(FCollisionObjectQueryParams::AllObjects));
	for (const FHitResult& Hit : Hits)
	{
		const UPrimitiveComponent* Component = Hit.GetComponent();
		if (Found.Num() >= Most) return;
		// The room and the player aren't parts.
		if (!Component || Component->ComponentTags.IsEmpty()) continue;
		const FString Id = Component->ComponentTags[0].ToString();
		if (Selected.Contains(Id)) return;
		// A power line is too thin to hide much.
		if (Types.Contains(Id) && !IsPowerLine(Types.FindRef(Id))) Found.Add(Id);
	}
}

/** How much of the points can be seen, from 0 to 1. For one part that is 0 when something is in front of its middle. */
double UDesignTools::SeenFrom(const FVector& Eye, const TArray<FVector>& Points) const
{
	const auto IsSeen = [this, &Eye](const FVector& At)
	{
		TSet<FString> Found;
		FindBlockers(Eye, At, 1, Found);
		return Found.IsEmpty();
	};
	if (Points.IsEmpty() || (Selected.Num() == 1 && !IsSeen(Points[0]))) return 0;
	int32 Seen = 0;
	for (const FVector& Point : Points) Seen += IsSeen(Point) ? 1 : 0;
	return static_cast<double>(Seen) / Points.Num();
}

void UDesignTools::BringIntoView()
{
	ACharacter* Body = Cast<ACharacter>(GetOwner());
	APlayerController* Player = Body ? Body->GetController<APlayerController>() : nullptr;
	if (!Host || !Player) return;
	ForgetView();
	const TArray<FVector> Points = SightPoints();
	if (Points.IsEmpty()) return;

	const FVector Middle = Points[0];
	double Size = DesignToolsView::LeastSize;
	for (const FVector& Point : Points) Size = FMath::Max(Size, FVector::Dist(Point, Middle));
	const double Away = Size * DesignToolsView::Fits;
	// Not the player's view point, which is that of the last picture and may be from before another jump.
	const UCameraComponent* Camera = Body->FindComponentByClass<UCameraComponent>();
	if (!Camera) return;
	const FVector Eyes = Camera->GetComponentLocation() - Body->GetActorLocation();

	TArray<FBox> Solid;
	for (const TPair<FString, FShownPart>& Part : Host->PartsOnScreen().All())
		if (Part.Value.Shape && !IsPowerLine(Types.FindRef(Part.Key))) Solid.Add(Part.Value.Shape->Bounds.GetBox());
	const FCollisionShape Shape = Body->GetCapsuleComponent()->GetCollisionShape();
	FCollisionQueryParams Params;
	Params.AddIgnoredComponent(Body->GetCapsuleComponent());
	/** The body has room there. Inside a part, the overlap alone wouldn't notice it. */
	const auto IsFree = [&](const FVector& From)
	{
		return !Solid.ContainsByPredicate([&From](const FBox& Box) { return Box.IsInsideOrOn(From); })
			&& !GetWorld()->OverlapBlockingTestByChannel(From - Eyes, FQuat::Identity, ECC_Pawn, Shape, Params);
	};

	// From where the player looks already if possible, and a little from above.
	const FRotator Now = Player->GetControlRotation().GetNormalized();
	const FRotator Usual(FMath::Clamp(Now.Pitch, -60.0, -25.0), Now.Yaw, 0);
	const auto TryAll = [&Usual](std::initializer_list<double> Distances, TFunctionRef<void(const FRotator&, double, double)> Try)
	{
		for (const double Distance : Distances)
			for (const double Pitch : {Usual.Pitch, -10.0, -45.0, -60.0, -85.0})
				for (double Turn = -150; Turn <= 180; Turn += 30)
					Try(FRotator(Pitch, Usual.Yaw + Turn, 0), Distance, 0.001 * (FMath::Abs(Turn) + FMath::Abs(Pitch - Usual.Pitch)));
	};

	FRotator View = Usual;
	FVector From = Middle - Usual.Vector() * Away;
	bool bFound = false;
	double Best = 0;
	// A clear sight, closer if need be. Of several parts, some are often hidden, so the best sight will do.
	const double Enough = Selected.Num() == 1 ? DesignToolsView::WellSeen : 0.01;
	TryAll({1, 0.6, 0.35}, [&](const FRotator& Next, double Distance, double Effort)
	{
		const FVector There = Middle - Next.Vector() * (Away * Distance);
		// Nothing can be better than all in sight.
		const double Cost = Effort + 0.2 * (1 - Distance);
		if ((bFound && 1 - Cost <= Best) || !IsFree(There)) return;
		const double Seen = SeenFrom(There, Points);
		if (Seen < Enough || (bFound && Seen - Cost <= Best)) return;
		Best = Seen - Cost;
		View = Next;
		From = There;
		bFound = true;
	});
	// Many designs have parts built right into others. Then the fewest that are in front go out of the way.
	if (!bFound)
	{
		TSet<FString> Fewest;
		TryAll({1, 1.5, 2.2}, [&](const FRotator& Next, double Distance, double Effort)
		{
			const FVector There = Middle - Next.Vector() * (Away * Distance);
			if (!IsFree(There)) return;
			TSet<FString> Blockers;
			// More than the fewest so far is enough to know.
			const int32 Most = bFound ? FMath::CeilToInt32(Best) : Types.Num();
			for (const FVector& Point : Points)
			{
				if (Blockers.Num() >= Most) return;
				FindBlockers(There, Point, Most, Blockers);
			}
			const double Cost = Blockers.Num() + Effort + Distance;
			if (bFound && Cost >= Best) return;
			Best = Cost;
			View = Next;
			From = There;
			Fewest = Blockers;
			bFound = true;
		});
		SetAside(Fewest);
	}

	// Walking, the player would fall right away.
	Body->GetCharacterMovement()->StopMovementImmediately();
	Body->GetCharacterMovement()->SetMovementMode(MOVE_Flying);
	Body->SetActorLocation(From - Eyes, false, nullptr, ETeleportType::TeleportPhysics);
	Player->SetControlRotation(View);
	bBrought = true;
	BroughtFor = Selected;
	BroughtAt = GetWorld()->GetTimeSeconds();
	OutlineEdges = FindOutline();
	OnChanged.Broadcast();
}

double UDesignTools::SinceBrought() const
{
	return GetWorld()->GetTimeSeconds() - BroughtAt;
}

/** The edges of the only selected part's plain shape, without those between flat pieces of one side. */
TArray<TPair<FVector, FVector>> UDesignTools::FindOutline() const
{
	TArray<TPair<FVector, FVector>> Edges;
	const FShownPart* Part = Selected.Num() == 1 ? Host->PartsOnScreen().All().Find(*Selected.CreateConstIterator()) : nullptr;
	const FProcMeshSection* Section = Part && Part->Shape ? Part->Shape->GetProcMeshSection(0) : nullptr;
	if (!Section) return Edges;
	TArray<DesignToolsView::FEdge> All;
	// The triangles don't share their corners, so these are told apart by where they are, to a tenth of a mm.
	using FSide = TPair<FIntVector, FIntVector>;
	TMap<FSide, int32> Known;
	const auto Place = [](const FVector& At) { return FIntVector(FMath::RoundToInt32(At.X * 100), FMath::RoundToInt32(At.Y * 100), FMath::RoundToInt32(At.Z * 100)); };
	const TArray<FProcMeshVertex>& Corners = Section->ProcVertexBuffer;
	const TArray<uint32>& Order = Section->ProcIndexBuffer;
	for (int32 I = 0; I + 2 < Order.Num(); I += 3)
	{
		const FVector Triangle[] = {Corners[Order[I]].Position, Corners[Order[I + 1]].Position, Corners[Order[I + 2]].Position};
		const FVector Normal = ((Triangle[1] - Triangle[0]) ^ (Triangle[2] - Triangle[0])).GetSafeNormal();
		for (int32 Side = 0; Side < 3; ++Side)
		{
			const FVector& From = Triangle[Side];
			const FVector& To = Triangle[(Side + 1) % 3];
			// The triangle on the other side has it the other way round.
			const FIntVector Start = Place(From), End = Place(To);
			if (const int32* Other = Known.Find(FSide(End, Start))) All[*Other].bSharp = (All[*Other].Normal | Normal) < 0.9;
			else Known.Add(FSide(Start, End), All.Add({From, To, Normal}));
		}
	}
	const FTransform At = Part->Shape->GetComponentTransform();
	for (const DesignToolsView::FEdge& Edge : All)
		if (Edge.bSharp) Edges.Emplace(At.TransformPosition(Edge.From), At.TransformPosition(Edge.To));
	return Edges;
}

void UDesignTools::SetAside(const TSet<FString>& Ids)
{
	Unhide(Aside);
	AsideIds = Ids;
	for (const FString& Id : AsideIds) Hide(Id, Aside);
}

void UDesignTools::ForgetView()
{
	SetAside({});
	bBrought = false;
	OutlineEdges.Empty();
}

void UDesignTools::KeepView()
{
	if (!bBrought) return;
	if (!bSelecting || BroughtFor.Num() != Selected.Num() || !BroughtFor.Includes(Selected)) return ForgetView();
	// The same parts may have been drawn anew, or be somewhere else.
	const TSet<FString> Ids = AsideIds;
	SetAside(Ids);
	OutlineEdges = FindOutline();
}
