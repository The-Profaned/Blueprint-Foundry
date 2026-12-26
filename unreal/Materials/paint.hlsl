// Shared by the masters that can be painted. Mask.r is how much primary paint, Mask.g how much secondary.
// The finish's roughness multiplies the surface's own, and its metal goes on top of the surface's own.
struct FPaint
{
	void Apply(inout float3 Color, inout float Metal, inout float Rough, float2 Mask, float3 Primary, float3 Secondary, float2 Finish, float Tint)
	{
		float Amount = saturate(Mask.r + Mask.g);
		float3 Coat = (Primary * Mask.r + Secondary * Mask.g) / max(Mask.r + Mask.g, 0.001);
		Color = lerp(Color, Color * Coat, Amount * Tint);
		Metal = lerp(Metal, max(Metal, Finish.x), Amount);
		Rough = lerp(Rough, saturate(Rough * Finish.y), Amount);
	}
	float3 Normal(float2 Packed)
	{
		float2 XY = Packed * 2 - 1;
		return float3(XY, sqrt(saturate(1 - dot(XY, XY))));
	}
};
FPaint Paint;
