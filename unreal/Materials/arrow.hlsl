// The sign of a railway switch. The game's picture has the arrows for straight on, left and right side by side and an empty
// field, and the front of the sign says in its second coordinates where it is in one of those. State counts them from 1.
float Lit = Texture2DSample(Icons, IconsSampler, float2((saturate(Arm.x) + max(State.x - 1, 0)) / 4, saturate(Arm.y))).r;
return SignColor * Lit * step(0.5, State.x) * step(Marks.r, 0.01);
