#!/usr/bin/env python3
"""Build data/clarin/manifest.json + data/clarin/audio/*.mp3 from the local ClarinStudioPL parquet files.
Only long sentences (151-300 characters), chosen for how densely they pack the target sounds and grouped
into chapters by sound. Transcripts are used exactly as they are in the corpus.
After building, run scripts/trim_silence.py.   Needs pyarrow and ffmpeg.
Usage: build_clarin_manifest.py PARQUET_DIR [--per-chapter 40]"""
import argparse, json, random, re, subprocess, sys
from collections import defaultdict
from pathlib import Path
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parent.parent
random.seed(11)
MIN_CHARS, MAX_CHARS = 151, 300

# Sound classes (Polish digraphs handled by the lookarounds so each letter is counted once)
HUSH = r"dż|sz|cz|rz|ż"                                    # szumiące
HISS = r"dz(?!i)|s(?![zi])|(?<![scrd])z(?!i)|c(?![zi])"    # syczące
RR = r"r(?!z)"                                             # the trilled r
ALL = f"{HUSH}|{HISS}|{RR}"                                # rz is matched by HUSH first, so r only counts alone
RX = {k: re.compile(v, re.I) for k, v in {"hush": HUSH, "hiss": HISS, "r": RR}.items()}

# number, title, tip, highlight regex. Listed easy -> hard.
CHAPTERS = {
    1: ("Hissing: S Z C DZ", f"{HISS}",
        "Teeth almost closed, tongue tip behind the lower teeth: sharp and bright, like English “s”, “z”, “ts” and “dz”."),
    2: ("Hushing: SZ CZ Ż RZ", f"{HUSH}",
        "Curl the tongue back: heavier than English “sh” and “ch”. rz sounds exactly like ż."),
    3: ("The Polish R", f"{RR}",
        "A quick tap or trill of the tongue tip on the ridge behind your upper teeth. It is never the English “r”."),
    4: ("Hissing vs hushing", f"{HUSH}|{HISS}",
        "Keep the pairs apart: s / sz, z / ż, c / cz. Bright and thin versus dark and heavy."),
    5: ("R and sibilants together", ALL,
        "Tongue-twister territory: r next to s, sz, cz and z. Go slowly first, then speed up."),
}
# pick hardest chapters first so that mixed sentences end up there and the early chapters stay pure
ORDER = [5, 4, 1, 2, 3]

def score(ch, h, u, r):
    s = h + u
    return {5: min(r, s), 4: min(h, u), 1: h - 0.7 * u - 0.3 * r,
            2: u - 0.7 * h - 0.3 * r, 3: r - 0.5 * s}[ch]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("parquet_dir")
    ap.add_argument("--per-chapter", type=int, default=40)
    ap.add_argument("--per-speaker", type=int, default=3)
    a = ap.parse_args()
    files = sorted(Path(a.parquet_dir).glob("*.parquet"))
    if not files: sys.exit("no parquet files found")

    pool = []                          # (file, row, meta, densities per 100 characters)
    for f in files:
        t = pq.read_table(f, columns=["transcription", "session", "recording", "speaker", "gender"])
        for i, r in enumerate(t.to_pylist()):
            s = r["transcription"]
            if r["recording"].startswith("sent") and MIN_CHARS <= len(s) <= MAX_CHARS:
                d = {k: 100 * len(x.findall(s)) / len(s) for k, x in RX.items()}
                pool.append((f, i, r, d))
    print(f"{len(pool)} long sentences", file=sys.stderr)

    picked, per, used = [], defaultdict(int), set()
    for ch in ORDER:
        ranked = sorted(pool, key=lambda p: -score(ch, p[3]["hiss"], p[3]["hush"], p[3]["r"]) + random.random() * 0.01)
        got = 0
        for f, i, r, d in ranked:
            if got == a.per_chapter: break
            key = (r["session"], r["recording"])
            if key in used or per[r["speaker"]] >= a.per_speaker: continue
            used.add(key); per[r["speaker"]] += 1; got += 1
            picked.append((ch, f, i, r, d))
        print(f"  {ch} · {CHAPTERS[ch][0]}: picked {got}", file=sys.stderr)

    out = ROOT / "data" / "clarin" / "audio"
    out.mkdir(parents=True, exist_ok=True)
    want = {f'{r["session"]}_{r["recording"]}.mp3' for _, _, _, r, _ in picked}
    for old in out.glob("*.mp3"):                  # clips of earlier selections that are no longer used
        if old.name not in want: old.unlink()
    byfile = defaultdict(list)
    for p in picked: byfile[p[1]].append(p)
    manifest = []
    for f, items in byfile.items():
        print("converting from", f.name, file=sys.stderr)
        audio = pq.read_table(f, columns=["audio"]).column("audio")
        for ch, _, i, r, d in items:
            cid = f'{r["session"]}_{r["recording"]}'
            dest = out / f"{cid}.mp3"
            data = audio[i].as_py()["bytes"]
            res = subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", "pipe:0", "-ac", "1",
                                  "-c:a", "libmp3lame", "-b:a", "48k", str(dest)], input=data)
            if res.returncode or not dest.exists():
                print("  ffmpeg failed for", cid, file=sys.stderr); continue
            title, focus, tip = CHAPTERS[ch]
            manifest.append({"id": cid, "text": r["transcription"], "audio": f"audio/{cid}.mp3",
                             "source": "clarin-studio-pl", "chapter": f"{ch} · {title}", "chapter_no": ch,
                             "focus": focus, "tip": tip, "speaker": r["speaker"], "gender": r["gender"]})
    manifest.sort(key=lambda e: (e["chapter_no"], len(e["text"])))
    (ROOT / "data" / "clarin" / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"wrote {len(manifest)} entries", file=sys.stderr)

if __name__ == "__main__":
    main()
