// A part that was just dismantled. It turns to bare metal and is gone from the top down, with glowing shreds at the edge.
// Times: when it starts, and how many seconds it takes. Below zero it plays backwards, which is how a few parts are built. The colors, sizes and the curve are the game's.
// How it puts them together isn't in its files, so the shreds are by eye.
struct FShreds
{
	float Random(float3 At) { return frac(sin(dot(At, float3(12.9898, 78.233, 37.719))) * 43758.5453); }
	float Noise(float3 At)
	{
		float3 Cell = floor(At), In = smoothstep(0, 1, frac(At));
		float4 Low = float4(Random(Cell), Random(Cell + float3(1, 0, 0)), Random(Cell + float3(0, 1, 0)), Random(Cell + float3(1, 1, 0)));
		float4 High = float4(Random(Cell + float3(0, 0, 1)), Random(Cell + float3(1, 0, 1)), Random(Cell + float3(0, 1, 1)), Random(Cell + float3(1, 1, 1)));
		float4 Level = lerp(Low, High, In.z);
		float2 Row = lerp(Level.xy, Level.zw, In.y);
		return lerp(Row.x, Row.y, In.x);
	}
};
FShreds Shreds;
float T = saturate((Seconds - Times.x) / max(abs(Times.y), 0.001));
if (Times.y < 0) T = 1 - T;
float Amount = 2 * T * T * T - 3 * T * T + 1 - 0.0116 * (T * T * T - 2 * T * T + T) - 1.6201 * (T * T * T - T * T);
float Long = max(length(Sweep), 1);
float3 At = Where - Begin;
float Rough = Shreds.Noise(At / 40) * 0.7 + Shreds.Noise(At / 11) * 0.3;
float Left = Long * Amount - dot(At, Sweep) / Long + 50 * (Rough - 0.5);
Opacity = T < 1 && Left >= 0 ? 1 : 0;
float Hot = exp(-max(Left, 0) / 25);
Glow = lerp(float3(1, 0, 0.031469), float3(1, 0.132213, 0), Hot) * Hot * 3 * Strength;
Metallic = 1;
Roughness = 0.5;
return lerp(0.14996, 0.351533, Rough);
