#pragma once

#include "Dom/JsonObject.h"

using FGlbObject = TSharedPtr<FJsonObject>;

/** Just what the exporter in docs/look-and-feel.md writes: one buffer, a flat list of nodes, indexed triangles. */
struct FGlb
{
	FGlbObject Root;
	TArrayView<const uint8> Binary;

	FGlbObject Item(const TCHAR* List, int32 Index) const
	{
		const TArray<TSharedPtr<FJsonValue>>* Items;
		if (!Root->TryGetArrayField(List, Items) || !Items->IsValidIndex(Index)) return nullptr;
		return (*Items)[Index]->AsObject();
	}

	TArrayView<const uint8> View(int32 Index) const
	{
		const FGlbObject Found = Item(TEXT("bufferViews"), Index);
		if (!Found) return {};
		int32 Offset = 0, Length = 0;
		Found->TryGetNumberField(TEXT("byteOffset"), Offset);
		Found->TryGetNumberField(TEXT("byteLength"), Length);
		if (Offset < 0 || Length < 0 || int64(Offset) + Length > Binary.Num()) return {};
		return Binary.Slice(Offset, Length);
	}

	/** Reads every element as numbers. Empty if the accessor is missing or points outside the file. */
	template <typename T>
	TArray<T> Read(int32 Index, int32 Width) const
	{
		const FGlbObject Accessor = Item(TEXT("accessors"), Index);
		int32 ViewIndex, Count, Type;
		if (!Accessor || !Accessor->TryGetNumberField(TEXT("bufferView"), ViewIndex) || !Accessor->TryGetNumberField(TEXT("count"), Count)
			|| !Accessor->TryGetNumberField(TEXT("componentType"), Type)) return {};
		const int32 Size = Type == 5126 || Type == 5125 ? 4 : Type == 5123 ? 2 : 0;
		const TArrayView<const uint8> Bytes = View(ViewIndex);
		int32 Offset = 0, Stride = Size * Width;
		Accessor->TryGetNumberField(TEXT("byteOffset"), Offset);
		if (Bytes.IsEmpty()) return {};
		Item(TEXT("bufferViews"), ViewIndex)->TryGetNumberField(TEXT("byteStride"), Stride);
		if (Size == 0 || Count <= 0 || Offset < 0 || Stride < Size * Width || int64(Offset) + int64(Count - 1) * Stride + Size * Width > Bytes.Num()) return {};

		TArray<T> Values;
		Values.Reserve(Count * Width);
		for (int32 Row = 0; Row < Count; ++Row)
			for (int32 Column = 0; Column < Width; ++Column)
			{
				const uint8* At = Bytes.GetData() + Offset + int64(Row) * Stride + Column * Size;
				if (Type == 5126) { float Value; FMemory::Memcpy(&Value, At, 4); Values.Add(T(Value)); }
				else if (Type == 5125) { uint32 Value; FMemory::Memcpy(&Value, At, 4); Values.Add(T(Value)); }
				else { uint16 Value; FMemory::Memcpy(&Value, At, 2); Values.Add(T(Value)); }
			}
		return Values;
	}
};
