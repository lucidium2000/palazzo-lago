#!/usr/bin/env python3
"""
Builds the pool band's drum kit samples (public/audio/drums/) from Big Rusty
Drums by Karoryfer Samples (CC0 1.0; the sfzinstruments mirror on GitHub,
pinned to one commit below). Run from the repo root:

    python3 -I tools/audio/build_drums.py [cache_dir]

For each piece it downloads the chosen velocity layers and round robins of
each microphone (the close mic and the overheads, which carry the room),
mixes them, trims the silence before the hit, cuts the tail where it has
died away (a fade over the end; cymbals are cut short of their full ring),
normalises each piece as a whole (so the soft layers stay soft), and packs
everything into one sprite (mono: the band's drums sound from one place on
the stage; mono keeps the decoded kit small), Ogg Opus 112 kbps.
The manifest (kit.json) gives each sample's place in its sprite.

Needs ffmpeg (with libopus) and numpy.
"""
import json
import os
import subprocess
import sys
import urllib.request

import numpy as np

COMMIT = 'f07ce00df34a46b6b08375be56fe116cf15782bc'
BASE = f'https://raw.githubusercontent.com/sfzinstruments/karoryfer.big-rusty-drums/{COMMIT}/Samples'
RATE = 48000
OUT = os.path.join('public', 'audio', 'drums')
GAP = 0.05

# name: (folder, file prefix, {mic: gain}, velocity layers (soft to loud), round robins, sprite, max length s)
PIECES = {
    'kick': ('kick_24/kick', 'k', {'kick': 1.0, 'oh': 0.4}, [3, 7, 11, 14], [1, 2, 3], 'kit', 0.8),
    'snare': ('snare_14/center', 'sn_center', {'top': 1.0, 'btm': 0.3, 'oh': 0.55}, [2, 5, 8, 10], [1, 2, 3], 'kit', 0.95),
    'rimshot': ('snare_14/rimshot', 'sn_rims', {'top': 1.0, 'btm': 0.3, 'oh': 0.55}, [2, 4, 6], [1, 2], 'kit', 1.0),
    'sidestick': ('snare_14/sidestick', 'sn_ss', {'top': 1.0, 'oh': 0.5}, [2, 4], [1, 2, 3], 'kit', 0.4),
    'tom1': ('tom_14/center', 't14', {'cl': 1.0, 'oh': 0.5}, [2, 4, 6], [1, 2, 3], 'kit', 1.25),
    'tom2': ('tom_15/center', 't15', {'cl': 1.0, 'oh': 0.5}, [2, 5, 7], [1, 2, 3], 'kit', 1.4),
    'floor': ('tom_18/center', 't18', {'cl': 1.0, 'oh': 0.5}, [3, 6, 8], [1, 2, 3], 'kit', 1.7),
    'hatClosed': ('hihat_14/cl', 'ht_cl', {'cl': 1.0, 'oh': 0.6}, [2, 4, 6], [1, 2, 3], 'kit', 0.5),
    'hatPedal': ('hihat_14/chik', 'ht_chik', {'cl': 1.0, 'oh': 0.6}, [2, 5], [1, 2], 'kit', 0.4),
    'hatOpen': ('hihat_14/open', 'ht_open', {'cl': 0.8, 'oh': 1.0}, [3, 6], [1, 2], 'kit', 2.2),
    'crash': ('crash_17/cr', 'cr', {'cl': 0.7, 'oh': 1.0}, [2, 4, 5], [1, 2], 'kit', 3.5),
    'ride': ('ride_22/rd', 'rd', {'cl': 0.9, 'oh': 0.8}, [3, 6, 9], [1, 2], 'kit', 2.8),
    'bell': ('ride_22/bl', 'rd_bl', {'cl': 0.9, 'oh': 0.8}, [2, 4], [1, 2], 'kit', 2.4),
}
SPRITES = {'kit': 1}
BITRATE = {'kit': '112k'}


def fetch(cache, rel):
    path = os.path.join(cache, rel)
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with urllib.request.urlopen(f'{BASE}/{rel}', timeout=60) as r:
            data = r.read()
        with open(path + '.part', 'wb') as f:
            f.write(data)
        os.replace(path + '.part', path)
    return path


def decode(path):
    """Float32 at RATE, shape (n, 2) (a mono file on both channels)."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', str(RATE), '-'], check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).astype(np.float64)


def envelope(x, block=240):
    a = np.abs(x).max(axis=1)
    n = len(a) // block
    return a[: n * block].reshape(n, block).max(axis=1)


def shape(x, max_len):
    """Trims the lead-in (keeps 1 ms before the hit), cuts the tail where it's 60 dB down (or at max_len), fades it out."""
    a = np.abs(x).max(axis=1)
    peak = a.max()
    start = int(np.argmax(a > peak * 0.05))
    start = max(0, start - int(0.001 * RATE))
    x = x[start:]
    env = envelope(x)
    above = np.nonzero(env > peak * 10 ** (-60 / 20))[0]
    end = (above[-1] + 1) * 240 if len(above) else len(x)
    end = min(end, int(max_len * RATE), len(x))
    x = x[:end].copy()
    # A fade over the last part: the last 30% (or 40 ms, whichever is longer) eases out.
    f = max(int(0.04 * RATE), int(len(x) * 0.3))
    f = min(f, len(x))
    x[-f:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, f)))[:, None] ** 1.5
    return x


def main():
    cache = sys.argv[1] if len(sys.argv) > 1 else os.path.join('tools', 'audio', 'src', 'drums-cache')
    os.makedirs(OUT, exist_ok=True)
    tracks = {s: [] for s in SPRITES}
    pos = {s: GAP for s in SPRITES}
    manifest = {
        'source': 'Big Rusty Drums by Karoryfer Samples (CC0 1.0), github.com/sfzinstruments/karoryfer.big-rusty-drums @ ' + COMMIT,
        'rate': RATE,
        'sprites': {s: f'{s}.ogg' for s in SPRITES},
        'sounds': {},
    }
    for name, (folder, prefix, mics, layers, rrs, sprite, max_len) in PIECES.items():
        takes = []
        for vl in layers:
            row = []
            for rr in rrs:
                mix = None
                for mic, g in mics.items():
                    x = decode(fetch(cache, f'{folder}/{mic}/{prefix}_vl{vl}_rr{rr}.flac')) * g
                    if mix is None:
                        mix = x
                    else:
                        n = max(len(mix), len(x))
                        mix = np.pad(mix, ((0, n - len(mix)), (0, 0))) + np.pad(x, ((0, n - len(x)), (0, 0)))
                if SPRITES[sprite] == 1:
                    mix = mix.mean(axis=1, keepdims=True)
                row.append(shape(mix, max_len))
            takes.append(row)
        peak = max(np.abs(t).max() for row in takes for t in row)
        scale = 0.89 / peak
        out_layers = []
        for row in takes:
            out_row = []
            for t in row:
                t = t * scale
                tracks[sprite].append((pos[sprite], t))
                rms = float(np.sqrt(np.mean(t[: int(0.1 * RATE)] ** 2)))
                out_row.append({'at': round(pos[sprite], 5), 'len': round(len(t) / RATE, 5), 'peak': round(float(np.abs(t).max()), 4), 'rms': round(rms, 4)})
                pos[sprite] += len(t) / RATE + GAP
            out_layers.append(out_row)
        manifest['sounds'][name] = {'sprite': sprite, 'layers': out_layers}
        print(f'{name}: {len(layers)} layers x {len(rrs)} rr')
    for s, ch in SPRITES.items():
        n = int((pos[s] + GAP) * RATE) + 1
        buf = np.zeros((n, ch))
        for at, t in tracks[s]:
            i = int(round(at * RATE))
            buf[i : i + len(t)] += t
        raw = np.clip(buf, -1, 1).astype(np.float32).tobytes()
        dst = os.path.join(OUT, f'{s}.ogg')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', str(ch), '-i', '-', '-c:a', 'libopus', '-b:a', BITRATE[s], '-vbr', 'on', '-compression_level', '10', '-application', 'audio', dst], input=raw, check=True)
        # (Also the raw mix, for the demo render: not shipped.)
        np.save(os.path.join(cache, f'{s}.npy'), buf.astype(np.float32))
        print(f'{dst}: {pos[s]:.1f} s, {os.path.getsize(dst) / 1024:.0f} KB')
    with open(os.path.join(OUT, 'kit.json'), 'w') as f:
        json.dump(manifest, f, indent=1)
        f.write('\n')


if __name__ == '__main__':
    main()
