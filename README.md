# Polish pronunciation trainer

    python3 -m http.server 8000
    # open http://localhost:8000/web/

## Data

| Dataset | In git? | Why |
|---|---|---|
| Common Voice pl (`data/manifest.json`, `data/audio/`, 240 short mp3s, ~5 MB) | yes | CC0, small, the app works straight after cloning |
| ClarinStudioPL (`data/clarin/`, ~18 MB) | **no** | licence forbids redistribution; the app falls back to Common Voice if absent |
| Raw corpora (Clarin parquet, ~5.6 GB) | **no** | far too large; only a curated subset is ever used |

Rebuild the Clarin set from your own copy of the corpus (needs `pyarrow`, `ffmpeg`):

    python3 scripts/build_clarin_manifest.py /path/to/clarin-studio-pl/data
    python3 scripts/trim_silence.py

Optional: `data/excluded_speakers.txt` (one speaker hash per line, git-ignored) is honoured by `scripts/build_manifest.py`.
