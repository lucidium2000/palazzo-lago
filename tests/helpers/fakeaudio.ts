import * as THREE from 'three';

/** A fake Web Audio graph for voices.ts (no browser): sources that count their starts and stops, gain ramps. */
export interface FakeSource {
  started: number;
  stopped: number;
  buffer: unknown;
  onended: unknown;
}

export function fakeAudio(state: 'running' | 'suspended' = 'running') {
  const sources: FakeSource[] = [];
  const ramps: number[] = [];
  const param = (v = 1) => ({
    value: v,
    setTargetAtTime(x: number) {
      this.value = x;
    },
    linearRampToValueAtTime(x: number) {
      ramps.push(x);
      this.value = x;
    },
    setValueAtTime(x: number) {
      this.value = x;
    },
    cancelScheduledValues() {},
  });
  const node = () => ({ connect() {}, disconnect() {} });
  const ctx = {
    currentTime: 0,
    state,
    sampleRate: 48000,
    createGain: () => ({ ...node(), gain: param(1) }),
    createPanner: () => ({ ...node(), positionX: param(0), positionY: param(0), positionZ: param(0), orientationX: param(0), orientationY: param(0), orientationZ: param(1) }),
    createAnalyser: () => ({ ...node(), fftSize: 512, smoothingTimeConstant: 0, context: null, getFloatTimeDomainData() {}, getByteFrequencyData() {} }),
    createBufferSource: () => {
      const s = {
        ...node(),
        buffer: null as unknown,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        onended: null as unknown,
        playbackRate: param(1),
        detune: param(0),
        started: 0,
        stopped: 0,
        start() {
          this.started++;
        },
        stop() {
          this.stopped++;
        },
      };
      sources.push(s);
      return s;
    },
    decodeAudioData: async () => ({ duration: 2 }),
  };
  const listener = Object.assign(new THREE.Object3D(), { context: ctx, getInput: () => node(), timeDelta: 0 });
  return { ctx, listener, sources, ramps };
}

