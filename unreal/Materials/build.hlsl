// A part while the build gun makes it. It rises in glowing orange, white-hot where it still grows, and then holds that until it is done.
// It grows along Sweep from Begin. Times: when it starts, how many seconds it grows, and when it is done.
// The colors and the glow's curve are the game's. How it puts them together isn't in its files: that is after videos.
float Now = Seconds - Times.x;
float Long = max(length(Sweep), 1);
float Left = Long * Now / max(Times.y, 0.001) - dot(Where - Begin, Sweep) / Long;
Opacity = Now >= 0 && Left >= 0 ? 1 : 0;
float Rest = saturate((Now - Times.y) / max(Times.z - Times.x - Times.y, 0.001));
float Swell = 1 + 0.35 * smoothstep(0, 0.65, Rest) * (1 - smoothstep(0.65, 1, Rest));
float Hot = Now < Times.y ? exp(-max(Left, 0) / 12) : 0;
// Lighter where it faces the eye, so that its shape stays readable.
float Seen = 0.55 + 0.45 * saturate(abs(dot(Facing, Eye)));
Glow = lerp(float3(1, 0.12, 0.012) * Seen * Swell * Strength, float3(1, 0.72, 0.45) * Strength * 4, Hot);
Roughness = 0.6;
return float3(1, 0.3, 0.04);
