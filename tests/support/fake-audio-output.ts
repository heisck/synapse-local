import { vi } from "vitest";

/**
 * An AudioContext that plays nothing: each buffer ends 5 ms after it starts. `currentTime` is the audio clock a test
 * controls (0 by default); `played` counts the buffers started, to tell whether dropped words still played.
 */
export function makeFakeAudioContext(audio: { currentTime?: () => number; played?: { count: number } } = {}) {
  return class FakeAudioContext {
    state = "running";
    get currentTime() {
      return audio.currentTime?.() ?? 0;
    }
    destination = {};
    createBuffer(_channels: number, length: number, sampleRate: number) {
      const data = new Float32Array(length);
      return { duration: length / sampleRate, getChannelData: () => data };
    }
    createBufferSource() {
      const source = {
        buffer: null as unknown,
        connect: vi.fn(),
        start: vi.fn(() => {
          if (audio.played) audio.played.count += 1;
          setTimeout(() => source.onended?.(), 5);
        }),
        stop: vi.fn(),
        onended: null as (() => void) | null,
      };
      return source;
    }
    resume = vi.fn(async () => {});
    close = vi.fn(async () => {});
  };
}

/** An audio clock that runs with real time from now, for tests where held commands wait on the voice. */
export function wallClockSeconds(): () => number {
  const startedAt = performance.now();
  return () => (performance.now() - startedAt) / 1000;
}

/** A microphone stream whose one track can be stopped. */
export function makeFakeMediaStream(): MediaStream {
  const track = { stop: vi.fn() } as unknown as MediaStreamTrack;
  return { getTracks: () => [track] } as unknown as MediaStream;
}

/** One frame of the voice helper's framed speech: a kind byte, a 4-byte length, then the payload. */
export function speechFrame(kind: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = kind;
  new DataView(out.buffer).setUint32(1, payload.length);
  out.set(payload, 5);
  return out;
}
