// Tinted, dirty glass that is clearer when looked straight through.
float Dirt = Texture2DSample(Masks, MasksSampler, UV * DirtScale).r;
float Edge = pow(1 - saturate(abs(dot(Facing, Eye))), 2);
Metallic = Metal;
// The waves come from all three sides, as a tube's own coordinates cover only a strip of the picture.
// shortcut: how big they are is by eye, from the icon.
float3 Side = normalize(cross(ddx(Place), ddy(Place)) + 1e-9), At = Place * 0.003;
Side *= Side;
float2 Lean = (Texture2DSample(Bumps, BumpsSampler, At.yz).rg * Side.x + Texture2DSample(Bumps, BumpsSampler, At.xz).rg * Side.y + Texture2DSample(Bumps, BumpsSampler, At.xy).rg * Side.z) * 2 - 1;
Normal = normalize(float3(Lean * Waves, 1));
Roughness = saturate(pow(max(Dirt, 0.0001), RoughPower) * RoughAmount + 0.05);
Opacity = lerp(OpacityRange.x, OpacityRange.y, saturate(Edge + Dirt * DirtAmount)) * (NeedsPower > 0 ? Power : 1);
// Clear glass scatters next to no light, and a hypertube mirrors in its own color.
return Tint * lerp(0.3, 1, Metal);
