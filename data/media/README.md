# RescueGrid Synthetic Media Assets

All media files in this directory are synthetically generated offline placeholders (public-domain / CC0 project assets) so the application works hermetically without external image or audio dependencies.

## Images
- `flooded_road_ward8.png`: Generated placeholder illustration of a flooded urban market road (`rep_004`).
- `rooftop_wave_unlocated.png`: Generated placeholder illustration of a flooded rooftop with no location metadata (`rep_021`).
- `submerged_transformer_ward6.png`: Generated placeholder illustration of a submerged electrical pole hazard (`rep_031`).

## Voice Audio
- `voice_ward5_school.wav`: Voice report for `rep_008` (Government High School, Ward 5, 20 people needing drinking water).
- `voice_unknown_loc.wav`: Voice report for `rep_027` (vague location near petrol bunk).
- `voice_ward4_water.wav`: Voice report for `rep_036` (Ward 4 Pump House Colony drinking water).

To regenerate the voice WAV files using the configured Nexus AI TTS model (`polly-standard`), run:
```bash
python3 scripts/generate_voice_assets.py
```
To replace any voice report with a self-recorded audio file, overwrite the corresponding `.wav` file in `data/media/` (16-bit PCM WAV or MP3 supported by `<audio>` and `whisper-1`).
