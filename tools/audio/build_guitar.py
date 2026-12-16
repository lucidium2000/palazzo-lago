#!/usr/bin/env python3
"""
Builds the pool band's electric guitar samples (public/audio/guitar/) from
Black And Green Guitars by Karoryfer Samples (CC0 1.0: a green Gretsch
Anniversary, recorded by Brian Wood; the sfzinstruments mirror on GitHub,
pinned to one commit below). Run from the repo root:

    python3 -I tools/audio/build_guitar.py [cache_dir]

Every third semitone from the low E (MIDI 40) to the high E's 15th fret
(79), two velocity layers of the plucked note (mf, f: the ordinary "twang"
articulation), and the staccato take (a short, damped note: what a palm mute
sounds like) at each: trimmed to just before the pick, the ring cut at a
few seconds with a fade, normalised over the whole set (the soft layer stays
soft), packed into one mono sprite, Ogg Opus. The manifest (guitar.json)
gives each take's place in it. In between, the nearest take is played a
semitone or so up or down (party/guitarsampler.ts).

Needs ffmpeg (with libopus) and numpy.
"""
import json
import os
import subprocess
import sys
import urllib.request

import numpy as np

COMMIT = 'b3b3249d37dc977a1a297bd2dc053e6d9b6b805c'
BASE = f'https://raw.githubusercontent.com/sfzinstruments/karoryfer.black-and-green-guitars/{COMMIT}/Samples/green'
RATE = 48000
OUT = os.path.join('public', 'audio', 'guitar')
GAP = 0.04
NOTES = list(range(40, 80, 3))
LAYERS = ['mf', 'f']
RING = 2.3
STAC = 0.45
BITRATE = '64k'
NAMES = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b']


def name(midi):
    return f'{NAMES[midi % 12]}{midi // 12}'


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
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', str(RATE), '-'], check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def shape(x, max_len):
    """Trims the lead-in (keeps 2 ms before the pick), cuts at max_len (or where it's 60 dB down), fades the end."""
    a = np.abs(x)
    peak = a.max()
    start = int(np.argmax(a > peak * 0.04))
    start = max(0, start - int(0.002 * RATE))
    x = x[start:]
    a = np.abs(x)
    above = np.nonzero(a > peak * 10 ** (-60 / 20))[0]
    end = above[-1] + 1 if len(above) else len(x)
    end = min(end, int(max_len * RATE), len(x))
    x = x[:end].copy()
    f = min(len(x), max(int(0.05 * RATE), int(len(x) * 0.35)))
    x[-f:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, f))) ** 1.5
    return x


def main():
    cache = sys.argv[1] if len(sys.argv) > 1 else os.path.join('tools', 'audio', 'src', 'guitar-cache')
    os.makedirs(OUT, exist_ok=True)
    takes = []
    for m in NOTES:
        row = {'midi': m, 'layers': [], 'stac': None}
        for lay in LAYERS:
            row['layers'].append(shape(decode(fetch(cache, f'ord/twang_{name(m)}_{lay}_rr1.wav')), RING))
        row['stac'] = shape(decode(fetch(cache, f'stac/staccato_{name(m)}_rr1.wav')), STAC)
        takes.append(row)
        print(f'{m} ({name(m)})')
    peak = max(max(np.abs(t).max() for t in r['layers']) for r in takes)
    peak = max(peak, max(np.abs(r['stac']).max() for r in takes))
    scale = 0.89 / peak
    pos = GAP
    track = []
    notes = []
    for r in takes:
        def put(t):
            nonlocal pos
            t = t * scale
            at = pos
            track.append((at, t))
            pos += len(t) / RATE + GAP
            return {'at': round(at, 5), 'len': round(len(t) / RATE, 5), 'peak': round(float(np.abs(t).max()), 4)}
        notes.append({'midi': r['midi'], 'layers': [put(t) for t in r['layers']], 'stac': put(r['stac'])})
    n = int((pos + GAP) * RATE) + 1
    buf = np.zeros(n)
    for at, t in track:
        i = int(round(at * RATE))
        buf[i : i + len(t)] += t
    raw = np.clip(buf, -1, 1).astype(np.float32).tobytes()
    dst = os.path.join(OUT, 'guitar.ogg')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', BITRATE, '-vbr', 'on', '-compression_level', '10', '-application', 'audio', dst], input=raw, check=True)
    np.save(os.path.join(cache, 'guitar.npy'), buf.astype(np.float32))
    manifest = {
        'source': 'Black And Green Guitars by Karoryfer Samples (CC0 1.0), github.com/sfzinstruments/karoryfer.black-and-green-guitars @ ' + COMMIT + ' (green: Gretsch Anniversary; twang mf/f, staccato)',
        'rate': RATE,
        'sprite': 'guitar.ogg',
        'layers': LAYERS,
        'notes': notes,
    }
    with open(os.path.join(OUT, 'guitar.json'), 'w') as f:
        json.dump(manifest, f, indent=1)
        f.write('\n')
    print(f'{dst}: {pos:.1f} s, {os.path.getsize(dst) / 1024:.0f} KB')


if __name__ == '__main__':
    main()
