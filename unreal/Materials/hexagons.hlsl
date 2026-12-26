// The windows of a converter. Masks: a number per hexagon, their edges. Without power a few of the edges still glow.
// shortcut: how many, and how large they are, is from the icon.
float3 Mark = Texture2DSample(Masks, MasksSampler, UV * Scale).rgb;
float Edge = smoothstep(0.45, 0.8, Mark.g);
Roughness = 0.35;
Glow = GlowColor * Edge * smoothstep(0.8, 0.9, Mark.r) * 1.5;
return Wash * (1 - 0.5 * Edge);
