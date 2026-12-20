# Polish Pronunciation Trainer (Wymowa)

A small browser app for practising Polish pronunciation by shadowing native speakers. Listen to a real recording, say the sentence yourself, then play both back to hear the difference.

No backend, no build step, no account. Everything runs in the browser, and your progress and recordings stay on your device.

![Screenshot of the trainer showing a sentence, the Listen / Speak / Compare steps and the chapter sidebar](docs/trainer.png)

## Features

- **Listen → Speak → Compare loop.** Guided mode walks you through the steps; manual mode gives each step its own button.
- **Sentences grouped by sound.** Chapters target the hard parts of Polish: ł/ó, the hushing sounds (sz cz ż rz), soft consonants (ś ć ź ń), consonant clusters, and so on. Each has a short tip and IPA.
- **Daily practice.** A spaced-repetition queue (simplified SM-2) that mixes new and due sentences. Rate each one Easy / Medium / Hard and it comes back when it's due.
- **Slow playback** (0.6×, 0.8×), automatic stop when you finish speaking, a microphone test, and keyboard shortcuts.
- **Your takes are kept.** Past recordings are stored locally in IndexedDB so you can compare over time. Tag problem sentences and mark them done.

## Quick start

You need Python 3 (or any static file server) and a modern browser with a microphone.

```bash
git clone <this-repo-url>
cd polish-trainer
python3 -m http.server 8000
```

Then open <http://localhost:8000/web/>.

Serve it over `http://localhost` rather than opening `index.html` directly: browsers only allow microphone access on `localhost` or HTTPS. The app works straight after cloning because the audio is included.

## Data

| Dataset | In git? | Notes |
|---|---|---|
| Common Voice Polish (`data/manifest.json`, `data/audio/`) | yes | 240 short mp3s, ~5 MB, CC0 |
| ClarinStudioPL (`data/clarin/`) | **no** | ~18 MB. The licence forbids redistribution; the app falls back to Common Voice if it's absent |

Switch datasets with the dropdown in the sidebar.

### Rebuilding the datasets (optional)

Only needed if you want to regenerate the data or add the Clarin set from your own copy of the corpus.

```bash
pip install -r requirements.txt   # numpy, pyarrow
# also requires ffmpeg on your PATH

# Clarin subset, from your own copy of the corpus
python3 scripts/build_clarin_manifest.py /path/to/clarin-studio-pl/data
python3 scripts/trim_silence.py

# Common Voice subset, from a local Common Voice pl tar.gz
python3 scripts/build_manifest.py /path/to/cv-corpus-pl.tar.gz --per-theme 40
```

`data/excluded_speakers.txt` (one speaker hash per line, git-ignored) lets `build_manifest.py` skip speakers you don't want.

## Project layout

```
web/       the app (index.html, app.js, daily.js, mictest.js, style.css)
docs/      README screenshots
data/      manifests and audio
scripts/   dataset build scripts
```

## Credits

Audio from [Mozilla Common Voice](https://commonvoice.mozilla.org/) (CC0) and, optionally, ClarinStudioPL.
