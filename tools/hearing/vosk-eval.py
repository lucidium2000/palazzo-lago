"""
The Vosk baseline on the test clips (tools/hearing/make-clips.ts): the game's
own model (public/asr/vosk-model-small-en-us-0.15), listening freely (no
grammar), as the game does near people. Python's `vosk` package (the same
Kaldi decoder vosk-browser compiles to WebAssembly; native here, so its times
are only a rough guide to the browser's).

    pip install vosk   (its `srt` dependency is only for subtitles: a stub will do)
    python3 tools/hearing/vosk-eval.py /tmp/hear-clips

Writes <clips>/vosk.json: {id: {text, ms}}. Score with tools/hearing/score.ts.
"""
import json, os, sys, tarfile, time, wave

clips_dir = sys.argv[1] if len(sys.argv) > 1 else '/tmp/hear-clips'
model_tar = 'public/asr/vosk-model-small-en-us-0.15.tar.gz'
model_dir = os.path.join(clips_dir, 'vosk-model')
if not os.path.isdir(model_dir):
    with tarfile.open(model_tar) as t:
        t.extractall(model_dir, filter='data')
inner = [d for d in os.listdir(model_dir) if os.path.isdir(os.path.join(model_dir, d))]
path = os.path.join(model_dir, inner[0]) if len(inner) == 1 and not os.path.exists(os.path.join(model_dir, 'am')) else model_dir

from vosk import Model, KaldiRecognizer, SetLogLevel  # noqa: E402

SetLogLevel(-1)
model = Model(path)
clips = json.load(open(os.path.join(clips_dir, 'clips.json')))
out = {}
for c in clips:
    w = wave.open(c['wav'])
    rec = KaldiRecognizer(model, w.getframerate())
    data = w.readframes(w.getnframes())
    t0 = time.perf_counter()
    text = []
    for i in range(0, len(data), 8192):
        if rec.AcceptWaveform(data[i:i + 8192]):
            text.append(json.loads(rec.Result()).get('text', ''))
    text.append(json.loads(rec.FinalResult()).get('text', ''))
    ms = (time.perf_counter() - t0) * 1000
    out[c['id']] = {'text': ' '.join(t for t in text if t).strip(), 'ms': round(ms, 1)}
json.dump(out, open(os.path.join(clips_dir, 'vosk.json'), 'w'), indent=1)
print(f'{len(out)} clips transcribed → {clips_dir}/vosk.json')
