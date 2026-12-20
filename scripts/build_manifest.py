#!/usr/bin/env python3
"""Build data/manifest.json + data/audio/ from a local Common Voice pl tar.gz.
Sentences are grouped into chapters by the Polish sound they drill.
Standard library only. Usage: build_manifest.py TARBALL [--per-theme 40]"""
import argparse, csv, io, json, random, re, sys, tarfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
random.seed(7)

HUSH = r"sz|cz|ż|rz|dż"
SOFT = r"ś|ć|ź|ń|dź|(?:dz|c|s|z|n)i(?=[aeouąę])"
CONS = r"[bcdfghjklłmnńprstwzśćźż]{4,}"

# (chapter, focus regex, tip, how to detect). Listed easy -> hard; assignment priority is hard -> easy.
THEMES = [
    ("1 · Ł and Ó", r"ł|ó",
     "ł is pronounced like the English “w”, and ó is simply “u”."),
    ("2 · Hushing sounds: SZ CZ Ż RZ", HUSH,
     "Curl the tongue back: heavier than English “sh” and “ch”. rz sounds exactly like ż."),
    ("3 · Nasal vowels: Ą Ę", r"ą|ę",
     "Let some air through your nose, but don’t add a hard “n” or “m” at the end."),
    ("4 · Soft sounds: Ś Ć Ź Ń", SOFT,
     "Tongue tip down, the middle of the tongue raised: a lighter, “smiling” sound. ci, si, zi and ni before a vowel are the same sounds."),
    ("5 · Hushing vs soft", f"{HUSH}|{SOFT}",
     "Hear the contrast: sz vs ś, cz vs ć, ż vs ź. Heavy and curled versus light and bright."),
    ("6 · Consonant clusters", CONS,
     "Do not slip a vowel between the consonants. Say the cluster in one quick breath."),
]
FOCUS = {t[0]: re.compile(t[1], re.I) for t in THEMES}

def theme_of(s):
    """Hardest matching theme wins, so each sentence lands in exactly one chapter."""
    low = s.lower()
    if re.search(CONS, low): return THEMES[5]
    if re.search(HUSH, low) and re.search(SOFT, low): return THEMES[4]
    if re.search(SOFT, low): return THEMES[3]
    if re.search(r"ą|ę", low): return THEMES[2]
    if re.search(HUSH, low): return THEMES[1]
    if re.search(r"ł|ó", low): return THEMES[0]
    return None

def read_tsv(f):
    return csv.DictReader(io.TextIOWrapper(f, encoding="utf-8"), delimiter="\t", quoting=csv.QUOTE_NONE)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tarball")
    ap.add_argument("--per-theme", type=int, default=40)
    ap.add_argument("--per-speaker", type=int, default=3)
    a = ap.parse_args()

    durations, rows = {}, []
    print("pass 1: metadata…", file=sys.stderr)
    with tarfile.open(a.tarball, "r|gz") as tar:
        for m in tar:
            name = m.name.rsplit("/", 1)[-1]
            if name == "clip_durations.tsv":
                durations = {r["clip"]: int(r["duration[ms]"]) for r in read_tsv(io.BytesIO(tar.extractfile(m).read()))}
            elif name == "validated.tsv":
                rows = list(read_tsv(io.BytesIO(tar.extractfile(m).read())))
            if durations and rows:
                break

    excl = [l.split("#")[0].strip() for l in (ROOT / "data" / "excluded_speakers.txt").read_text().splitlines()] \
        if (ROOT / "data" / "excluded_speakers.txt").exists() else []
    excl = [e for e in excl if e]
    pools, seen = defaultdict(list), set()
    for r in rows:
        s = r["sentence"].strip().strip('"')
        d = durations.get(r["path"], 0)
        if (int(r["up_votes"] or 0) < 2 or int(r["down_votes"] or 0) > 0
                or not 15 <= len(s) <= 70 or not 2000 <= d <= 6000 or s in seen):
            continue
        seen.add(s)
        th = theme_of(s)
        if th:
            n = len(FOCUS[th[0]].findall(s))
            # dense in the target sound, and short; a little noise for variety
            pools[th[0]].append((-min(n, 3), len(s) + random.random() * 20, r, s, th))

    picked, per = [], defaultdict(int)
    for name, _, _ in THEMES:
        got = 0
        for _, _, r, s, th in sorted(pools[name], key=lambda c: c[:2]):
            if got == a.per_theme: break
            if any(r["client_id"].startswith(e) for e in excl): continue
            if per[r["client_id"]] >= a.per_speaker: continue
            per[r["client_id"]] += 1
            picked.append((r, s, th)); got += 1
        print(f"  {name}: {len(pools[name])} candidates, picked {got}", file=sys.stderr)

    want = {r["path"] for r, _, _ in picked}
    out = ROOT / "data" / "audio"
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("common_voice_pl_*.mp3"):   # earlier selections that are no longer used
        if old.name not in want: old.unlink()
    print("pass 2: extracting clips…", file=sys.stderr)
    got = 0
    with tarfile.open(a.tarball, "r|gz") as tar:
        for m in tar:
            n = m.name.rsplit("/", 1)[-1]
            if n in want:
                (out / n).write_bytes(tar.extractfile(m).read())
                got += 1
                if got == len(want): break

    manifest = [{"id": r["path"][:-4], "text": s, "audio": f"audio/{r['path']}",
                 "source": "common-voice-28.0-pl", "chapter": th[0], "chapter_no": int(th[0][0]), "focus": th[1], "tip": th[2]}
                for r, s, th in picked if (out / r["path"]).exists()]
    (ROOT / "data" / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"wrote {len(manifest)} entries", file=sys.stderr)

if __name__ == "__main__":
    main()
