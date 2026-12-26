// A shutter's eight blades turn in their own plane. Arm is where a point is from the middle of the tube, and zero for the rest of the part.
// Green counts the blades, clockwise from the top. The hinges and the turn are measured from the game's icon of an open shutter.
if (!any(Arm)) return 0;
float2 Hinge, Turn;
sincos(radians(45 * round(Marks.g * 10) - 18), Hinge.x, Hinge.y);
sincos(radians(-63) * (1 - Far.x), Turn.x, Turn.y);
Hinge *= 76.6;
float2 From = Arm.xy - Hinge;
float2 To = Hinge + float2(From.x * Turn.y - From.y * Turn.x, From.x * Turn.x + From.y * Turn.y);
// No corner comes out through the case.
To *= min(1, 95 / length(To));
return float3(0, To - Arm.xy);
