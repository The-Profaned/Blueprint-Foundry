// Christmas lights swing sideways, most in the middle of the line. State is that way, in the line's own space.
// The game's material has how far and how fast. That the fast one counts swings per second is a guess.
return normalize(State + 0.0001) * Swing * sin(6.2831853 * SwingSpeed * Seconds) * 4 * UV.x * (1 - UV.x);
