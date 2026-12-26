// Christmas lights on a cable. Their one picture holds brightness, roughness, what glows and the outline.
// State is as many times as long as the picture is repeated along the line.
float2 At = float2(UV.x * max(length(State), 1), UV.y);
float4 Of = Texture2DSample(Masks, MasksSampler, At);
Normal = Paint.Normal(Texture2DSample(Bumps, BumpsSampler, At).rg);
Metallic = 0;
Roughness = Of.g;
Glow = GlowColor * Of.b * GlowAmount;
Opacity = Of.a;
return Of.rrr;
