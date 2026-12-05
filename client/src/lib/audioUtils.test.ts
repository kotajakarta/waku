import { describe, expect, it } from 'vitest';
import {
  encodePcmToWav,
  fallbackWaveformBars,
  formatAudioDuration,
  normalizeVoiceNoteBlob,
} from './audioUtils';

describe('audioUtils', () => {
  it('formats audio durations cleanly', () => {
    expect(formatAudioDuration(0)).toBe('0:00');
    expect(formatAudioDuration(7)).toBe('0:07');
    expect(formatAudioDuration(65)).toBe('1:05');
    expect(formatAudioDuration(Number.NaN)).toBe('0:00');
    expect(formatAudioDuration(Number.POSITIVE_INFINITY)).toBe('0:00');
  });

  it('generates deterministic bounded waveform bars', () => {
    const a = fallbackWaveformBars('msg-1', 28);
    const b = fallbackWaveformBars('msg-1', 28);
    const c = fallbackWaveformBars('msg-2', 28);
    expect(a).toHaveLength(28);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    for (const val of a) {
      expect(val).toBeGreaterThanOrEqual(0.18);
      expect(val).toBeLessThanOrEqual(1);
    }
  });

  it('encodes PCM Float32 samples into a valid RIFF/WAVE header', async () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const wav = encodePcmToWav(samples, 16000);
    expect(wav.type).toBe('audio/wav');
    expect(wav.size).toBe(44 + samples.length * 2);

    const bytes = new Uint8Array(await wav.arrayBuffer());
    const riff = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
    const wave = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
    expect(riff).toBe('RIFF');
    expect(wave).toBe('WAVE');
  });

  it('strips codec parameters from OGG Opus blobs without re-encoding', async () => {
    const raw = new Blob([new Uint8Array([0x4f, 0x67, 0x67, 0x53])], {
      type: 'audio/ogg;codecs=opus',
    });
    const result = await normalizeVoiceNoteBlob(raw);
    expect(result.ext).toBe('ogg');
    expect(result.blob.type).toBe('audio/ogg');
  });
});
