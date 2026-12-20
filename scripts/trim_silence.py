#!/usr/bin/env python3
"""Trim leading and trailing silence from every mp3 under data/ (Common Voice + Clarin). Safe to re-run.
Speech = frames well above the clip's own noise floor; the cut keeps a short natural lead-in / tail.
Usage: trim_silence.py [--dry-run] [--keep 0.35] [--keep-tail 0.4] [--min-cut 0.4]"""
import argparse, subprocess, os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SR, FRAME = 16000, 320            # 20 ms frames

def analyze(path):
    """(speech_start, speech_end, duration) in seconds, or None if the clip has no clear speech/noise contrast"""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"],
                         capture_output=True).stdout
    x = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
    n = len(x) // FRAME
    if n < 10: return None
    pw = (x[:n * FRAME].reshape(n, FRAME) ** 2).mean(1)
    db = 10 * np.log10(pw + 1e-14)
    floor, peak = np.percentile(db, 10), np.percentile(db, 95)
    if peak - floor < 15: return None
    thr = floor + 0.35 * (peak - floor)             # a third of the way from noise to speech level
    loud = db > thr
    runs = np.flatnonzero(loud[:-2] & loud[1:-1] & loud[2:])      # 3 loud frames in a row
    if not len(runs): return None
    first, last = runs[0], runs[-1] + 2
    # soft starts/ends (breath, "sz", fading vowels) sit below thr: widen to where the rise/decay begins/ends
    sm = 10 * np.log10(np.convolve(pw, np.ones(5) / 5, "same") + 1e-14)
    j = first
    while j > 0 and first - j < 25 and sm[j - 1] > thr - 10: j -= 1
    k = last
    while k < n - 1 and k - last < 25 and sm[k + 1] > thr - 10: k += 1
    return j * FRAME / SR, (k + 1) * FRAME / SR, len(x) / SR

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--keep", type=float, default=0.35, help="seconds of lead-in to keep before speech")
    ap.add_argument("--keep-tail", type=float, default=0.4, help="seconds to keep after speech")
    ap.add_argument("--min-cut", type=float, default=0.4, help="only trim an end if at least this much is removed")
    a = ap.parse_args()
    files = sorted((ROOT / "data").rglob("*.mp3"))
    with ThreadPoolExecutor(8) as ex:
        res = list(ex.map(analyze, files))

    def bucket(v): return "<0.5s" if v < .5 else "0.5-1s" if v < 1 else "1-2s" if v < 2 else ">2s"
    lead, tail, todo, unclear = {}, {}, [], []
    for f, r in zip(files, res):
        if r is None: unclear.append(f.name); continue
        s, e, d = r
        grp = "clarin" if f.parent.parent.name == "clarin" else "common-voice"
        lead.setdefault(grp, {}).setdefault(bucket(s), 0); lead[grp][bucket(s)] += 1
        tail.setdefault(grp, {}).setdefault(bucket(d - e), 0); tail[grp][bucket(d - e)] += 1
        start = s - a.keep if s - a.keep >= a.min_cut else 0.0
        end = e + a.keep_tail if d - (e + a.keep_tail) >= a.min_cut else d
        if start > 0 or end < d: todo.append((f, start, end))
    for g in lead: print(f"{g:13} lead {dict(sorted(lead[g].items()))}  tail {dict(sorted(tail[g].items()))}")
    print(f"{len(files)} files | to trim: {len(todo)} | unclear (left alone): {len(unclear)}", unclear[:5])
    if a.dry_run or not todo: return

    def cut(item):
        f, start, end = item
        tmp = f.with_suffix(".tmp.mp3")
        r = subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{start:.3f}", "-t", f"{end - start:.3f}", "-i", str(f),
                            "-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k", str(tmp)])
        if r.returncode == 0 and tmp.exists() and tmp.stat().st_size > 1000: os.replace(tmp, f); return True
        tmp.unlink(missing_ok=True); return False
    with ThreadPoolExecutor(8) as ex: ok = list(ex.map(cut, todo))
    print(f"trimmed {sum(ok)} of {len(todo)} files")

if __name__ == "__main__":
    main()
