// The small sheet of light in front of the build gun: brightest where it leaves the gun, and soft at its sides and its end.
// shortcut: its size is the game's, how it fades is by eye, as the files don't say it in a way that can be read.
float Side = 1 - abs(2 * UV.x - 1);
float Glow = smoothstep(0, 0.35, Side) * pow(saturate(1 - UV.y), 1.5) * smoothstep(0, 0.04, UV.y);
Opacity = 1;
return Tint * Glow * (0.8 + 0.2 * sin(UV.y * 90 - Seconds * 6));
