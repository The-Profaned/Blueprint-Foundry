// Panel lines and bolts, drawn over the surface below and changing only its bumps.
Normal = Paint.Normal(Texture2DSample(Bumps, BumpsSampler, UV).rg);
Opacity = Texture2DSample(Masks, MasksSampler, UV).r;
return 0;
