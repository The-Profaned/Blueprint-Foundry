// How full a power storage is. Masks: the frame, the five steps, their order. Nothing has power here, so it is empty.
float3 Mark = Texture2DSample(Albedo, AlbedoSampler, UV).rgb;
Glow = 0.75 * Mark.r;
return lerp(0.17, 0.23, step(0.5, Mark.g));
