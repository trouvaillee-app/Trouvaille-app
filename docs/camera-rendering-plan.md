# Camera rendering and photographic frames

## Direction

Use the current Capacitor camera and WebGL renderer. Treat the incoming browser camera frame and decoded imports as display-referred SDR. Keep look development offline or local and use the same color table in Capture, Develop, Compose and JPEG export. Keep Liquid Glass on the controls. The selected visual direction is editorial daylight with restrained skin color, alongside tungsten and silver prints for other lighting.

## Research and decisions

- Dazz describes half-frame, slide and instant formats. NOMO combines film response, grain and borders per camera. Use the relationship between an aperture, a pair of pictures and a print margin as the frame reference. [Dazz](https://apps.apple.com/us/app/dazz-cam-vintage-camera/id1422471180) · [NOMO](https://apps.apple.com/gb/app/nomo-cam-point-and-shoot/id1362548649)
- Spektrafilm separates its spectral simulation from LUT creation. A lightweight RGB table fits the existing viewfinder. Use Trouvaille-authored transforms with a known sRGB input, mixed with licensed photographic tables. The cedeber archive includes contributions from several sources, including Apple Photo and Pixelmator. Use curated CC0 color tables alongside Trouvaille-authored transforms. [Spektrafilm](https://github.com/andreavolpato/spektrafilm) · [HaldCLUT sources](https://github.com/cedeber/hald-clut)
- AgX maps scene-referred data to a display. The existing JPEG and video inputs already carry a display rendering. Linearize their transfer function for exposure and white balance, then shape the print shoulder for this input. A native Metal camera would make sense with a future RAW capture path. [AgX configuration](https://github.com/sobotka/AgX/blob/main/config.ocio) · [GPUImage3](https://github.com/BradLarson/GPUImage3)

## Implementation and acceptance

1. Version the new recipes. Keep v1 render behavior for saved photos, looks and shared recipes. Preserve Original and the existing edit controls.
2. Bake original 3D color tables locally and cache them. Use trilinear lookup on GPU and CPU. Shape saturation by hue and luminance, retain neutral whites and differentiate the two monochrome responses.
3. Build spatial halation and neutral bloom from local highlight energy. Finish with luminance-weighted grain and corner falloff. Animate live grain and keep still-image exports reproducible. Preview film and tone thumbnails on the current camera scene.
4. Add a real half-frame pair and a square print to Capture and Compose. Keep the margins proportional and place optional captions outside the image. Remove fictitious dates and default prose from new personal frames.
5. Compare identical daylight, night and neutral subjects through the real renderer. Check GPU/fallback color agreement, highlight spill, monochrome neutrality, deterministic JPEG output, recipe persistence and frame dimensions. Check actual iPhone frame pacing separately from browser verification.

## Color data in the app

Nine stock recipes mix eight DAEDAL reference tables with Trouvaille print response. The Film & Mono pack contributes Stock 250D, Portrait 400, Stock 500T and Reversal 100. Travel & Documentary contributes Green Forest, Urban Concrete, Clean Doc and Nordic Doc. DAEDAL identifies them as creative Rec.709 LUTs and includes a CC0 1.0 dedication in both archives. The bake assumes a gamma 2.4 display for that material, converts to and from sRGB, and resamples each 33³ table to a compact 17³ atlas. The two published archives can regenerate the binary with Python's standard library.

[Film & Mono](https://daedal.art/resources/film-and-mono-pack/) · [Travel & Documentary](https://daedal.art/resources/travel-and-documentary-pack/) · [CC0](https://creativecommons.org/publicdomain/zero/1.0/)

```sh
python scripts/bake-print-tables.py DAEDAL_Film_and_Mono_Pack.zip DAEDAL_Travel_and_Documentary_Pack.zip
```

## Camera reference follow-up

[DAZZ Retro Camera](https://github.com/ganjmeng/dazz-retro-camera), [CameraView](https://github.com/natario1/CameraView) and [FastttCamera](https://github.com/IFTTT/FastttCamera) describe camera pipelines with distinct preview and capture work. The Trouvaille viewfinder keeps its renderer, schedules work on video frames and budgets about 30 renders per second. Capture still uses frames from the existing video stream. [YPImagePicker](https://github.com/Yummypets/YPImagePicker) provided the multi-selection reference. In Roll, one selected photo opens in Develop and a batch stays in Roll. [vsco.css](https://github.com/Spiderpig86/vsco.css) provided a color-treatment reference. The repo declares no license. Soft Daylight and Cool Print use new Trouvaille-authored parameters.

Adi Ulitski's supplied 8K archive permits modification and use in apps and restricts redistribution of standalone files. The app uses three 64 × 64 grayscale contrast fields. Silver Scan uses local detail from Texture 2. Edge Mark uses the positive residual and local detail from Texture 6. Fiber Paper uses midtone-centered density and local detail from Texture 8. Each field is cropped, filtered, quantized and integrated into the Patina renderer. [Adi Ulitski](https://www.behance.net/ulitski)

ORIA's ZIP had no license text. Pixelbuddha labels the free download tier personal-use. Instant Paper is drawn in Canvas with an optional caption and a deeper paper margin. Its proportions reference Nathanael Arias's mockup. [Pixelbuddha](https://pixelbuddha.net/effects/4838-retro-camera-photo-effect) · [Nathanael Arias](https://www.behance.net/gallery/81871479/Full-Polaroid-Mockup-FREE)
