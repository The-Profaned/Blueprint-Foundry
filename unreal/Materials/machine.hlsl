// Machines share one set of nine surfaces, laid out three by three in the first UV set:
// 0 primary paint, 1 composite, 2 rubber, 3 secondary paint, 4 worn metal, 5 plastic, 6 bright metal, 7 dark metal, 8 lights.
float2 Cell = clamp(floor(UV * 3), 0, 2);
int Layer = Cell.y * 3 + Cell.x;
float2 At = frac(UV * 3), Dx = DDX(UV) * 3, Dy = DDY(UV) * 3;
float3 Color = Texture2DArraySampleGrad(Albedo, AlbedoSampler, float3(At, Layer), Dx, Dy).rgb;
float4 Surface = Texture2DArraySampleGrad(Masks, MasksSampler, float3(At, Layer), Dx, Dy);
Normal = Paint.Normal(Texture2DArraySampleGrad(Bumps, BumpsSampler, float3(At, Layer), Dx, Dy).rg);
if (Layer == 1) Color *= Composite;
if (Layer == 5) Color *= Plastic;
Metallic = Surface.r;
Roughness = Surface.g;
Glow = 0;
if (Layer == 8)
{
	// This one isn't a surface. Its quarters are heat, the lights over the inputs and outputs, lamps, and plain black with a few dots.
	Metallic = 0;
	Roughness = 0.6;
	if (At.y >= 0.5) Glow = At.x < 0.5 ? LampColor * LampAmount : Surface.b * LampColor * LampAmount;
	else Glow = At.x < 0.5 ? HeatColor * HeatAmount : At.x < 0.75 ? InputColor * SignAmount : OutputColor * SignAmount;
	Glow *= Power;
}
Paint.Apply(Color, Metallic, Roughness, float2(Layer == 0, Layer == 3), Primary, Secondary, Finish, 1);
Shade = saturate(pow(max(Texture2DSample(Areas, AreasSampler, ShadeUV).r, 0.0001), ShadePower) * ShadeAmount);
return Color;
