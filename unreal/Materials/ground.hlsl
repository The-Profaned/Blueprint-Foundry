// The land's surface. land.hlsl has its colors.
float2 At = Where.xy;
// Between the short and the long side of what a pixel covers, for the long side alone blurs all that is seen at a slant.
float Pixel = sqrt(max(length(ddx(At)) * length(ddy(At)), 0.0001));
float Steep, Bare;
float3 Color = Land.Color(Where, Facing.z, Pixel, Steep, Bare);
Roughness = lerp(0.92, 0.8, Steep);
// From the difference in height a short way along x and y.
float Step = max(1.5, Pixel);
float Here = Land.Height(At, Pixel);
Normal = normalize(float3(Here - Land.Height(At + float2(Step, 0), Pixel), Here - Land.Height(At + float2(0, Step), Pixel), Step * 1.5));
return Color;
