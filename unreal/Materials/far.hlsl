// How far away the one looking is: 0 up to NearTo cm, 1 from FadeOver cm past that.
return saturate((distance(Middle, Camera) - NearTo) / FadeOver);
