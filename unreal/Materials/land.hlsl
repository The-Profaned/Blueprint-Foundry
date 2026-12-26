// The land around the designer: grass, dry patches, bare earth, and rock where it is steep. The game's own landscape isn't
// in the files that were read, so all of this is a likeness by eye. It is as bright as the plain gray it replaces, for the eye adapts to it.
struct FLand
{
	float Random(int2 Cell)
	{
		uint H = (uint(Cell.x) * 1597334677u) ^ (uint(Cell.y) * 3812015801u);
		H = (H ^ (H >> 15)) * 2246822519u;
		return float((H ^ (H >> 13)) & 0xFFFFFF) / 16777215.0;
	}
	float Noise(float2 At)
	{
		int2 Cell = int2(floor(At));
		float2 In = At - floor(At);
		In = In * In * (3 - 2 * In);
		return lerp(lerp(Random(Cell), Random(Cell + int2(1, 0)), In.x), lerp(Random(Cell + int2(0, 1)), Random(Cell + int2(1, 1)), In.x), In.y);
	}
	// Around 0.5. What is finer than a pixel is left out, or it would flicker.
	float Layers(float2 At, float Size, int Count, float Pixel)
	{
		float Sum = 0.5, Amount = 0.25;
		for (int I = 0; I < Count; I++)
		{
			float Seen = saturate(Size / max(Pixel, 0.001) * 0.5 - 1);
			if (Seen <= 0) break;
			Sum += (Noise(At / Size + 17.3 * I) - 0.5) * 2 * Amount * Seen;
			// Turned a little each time, so that the cells don't line up.
			At = float2(0.8 * At.x - 0.6 * At.y, 0.6 * At.x + 0.8 * At.y);
			Size *= 0.47;
			Amount *= 0.55;
		}
		return Sum;
	}
	float Height(float2 At, float Pixel) { return Layers(At, 90, 3, Pixel) * 14 + Layers(At * float2(1, 0.45), 7, 3, Pixel) * 5; }
	// Bare is above 0.5 where nothing grows.
	float3 Color(float3 Where, float Upright, float Pixel, out float Steep, out float Bare)
	{
		float2 At = Where.xy;
		float Wide = Layers(At, 9000, 4, Pixel), Patch = Layers(At + 5000, 700, 5, Pixel), Tufts = Layers(At, 60, 3, Pixel), Blades = Layers(At * float2(1, 0.45), 9, 3, Pixel);
		float Light = saturate((Blades - 0.5) * 1.2 + (Tufts - 0.5) * 1.2 + 0.5);
		float3 Grass = lerp(float3(0.055, 0.075, 0.024), float3(0.135, 0.16, 0.055), Light);
		float3 Dry = lerp(float3(0.125, 0.105, 0.048), float3(0.25, 0.21, 0.105), Light);
		float3 Earth = float3(0.15, 0.108, 0.072) * (0.5 + 0.5 * Patch + 0.5 * Tufts);
		float3 Rock = float3(0.17, 0.155, 0.135) * (0.5 + Layers(At + Where.z * 1.7, 500, 5, Pixel));
		Bare = smoothstep(0.59, 0.66, Patch * 0.8 + Tufts * 0.2);
		Steep = smoothstep(0.93, 0.8, Upright + (Patch - 0.5) * 0.15);
		float3 Color = lerp(Grass, Dry, smoothstep(0.48, 0.66, Wide * 0.6 + Patch * 0.4));
		return lerp(lerp(Color, Earth, Bare), Rock, Steep);
	}
};
FLand Land;
