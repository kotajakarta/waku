export function formatAudioDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function fallbackWaveformBars(seed: string, barCount = 28): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    const norm = ((hash >>> 0) % 1000) / 1000;
    // Shape slightly taller in the middle like natural speech
    const envelope = 0.55 + 0.45 * Math.sin(((i + 0.5) / barCount) * Math.PI);
    bars.push(Math.max(0.18, Math.min(1, (0.22 + norm * 0.78) * envelope)));
  }
  return bars;
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i += 1) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function downsampleMono(
  channels: Float32Array[],
  inputRate: number,
  targetRate: number
): Float32Array {
  const frameCount = channels[0]?.length ?? 0;
  if (frameCount === 0) return new Float32Array(0);

  const mono = new Float32Array(frameCount);
  const channelCount = channels.length;
  for (let i = 0; i < frameCount; i += 1) {
    let sum = 0;
    for (let c = 0; c < channelCount; c += 1) {
      sum += channels[c]![i] ?? 0;
    }
    mono[i] = sum / channelCount;
  }

  if (inputRate <= targetRate) {
    return mono;
  }

  const ratio = inputRate / targetRate;
  const outLength = Math.max(1, Math.round(frameCount / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(frameCount, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += mono[j]!;
      count += 1;
    }
    out[i] = count > 0 ? sum / count : mono[Math.min(start, frameCount - 1)]!;
  }
  return out;
}

export function encodePcmToWav(samples: Float32Array, sampleRate: number): Blob {
  const bytesPerSample = 2;
  const dataLength = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true); // 16-bit
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function getAudioContextConstructor(): (typeof AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export async function normalizeVoiceNoteBlob(
  rawBlob: Blob
): Promise<{ blob: Blob; ext: string; durationSec?: number }> {
  const baseMime = (rawBlob.type || 'audio/ogg').split(';')[0]?.trim().toLowerCase() || 'audio/ogg';

  // OGG Opus is already WhatsApp-native PTT format
  if (baseMime === 'audio/ogg') {
    return {
      blob: rawBlob.type === 'audio/ogg' ? rawBlob : new Blob([rawBlob], { type: 'audio/ogg' }),
      ext: 'ogg',
    };
  }

  // Convert Chromium WebM/other recordings into compact 16kHz mono WAV for universal GOWA/WhatsApp compatibility
  const Ctor = getAudioContextConstructor();
  if (Ctor) {
    let ctx: AudioContext | null = null;
    try {
      ctx = new Ctor();
      const arrayBuf = await rawBlob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      const channels: Float32Array[] = [];
      for (let c = 0; c < decoded.numberOfChannels; c += 1) {
        channels.push(decoded.getChannelData(c));
      }
      const targetRate = Math.min(16000, decoded.sampleRate);
      const mono = downsampleMono(channels, decoded.sampleRate, targetRate);
      const wavBlob = encodePcmToWav(mono, targetRate);
      return {
        blob: wavBlob,
        ext: 'wav',
        durationSec: Number.isFinite(decoded.duration) ? decoded.duration : undefined,
      };
    } catch {
      // Fallback to cleaned original blob if browser cannot decode
    } finally {
      if (ctx) {
        void ctx.close().catch(() => undefined);
      }
    }
  }

  const fallbackMime = baseMime === 'video/webm' ? 'audio/webm' : baseMime;
  const fallbackExt = fallbackMime.includes('wav')
    ? 'wav'
    : fallbackMime.includes('mp4') || fallbackMime.includes('m4a')
      ? 'm4a'
      : fallbackMime.includes('mpeg')
        ? 'mp3'
        : fallbackMime.includes('webm')
          ? 'webm'
          : 'ogg';

  return {
    blob: new Blob([rawBlob], { type: fallbackMime }),
    ext: fallbackExt,
  };
}

export async function extractWaveformPeaks(
  blob: Blob,
  barCount = 28
): Promise<{ bars: number[]; durationSec?: number } | null> {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  let ctx: AudioContext | null = null;
  try {
    ctx = new Ctor();
    const arrayBuf = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    const channelData = decoded.getChannelData(0);
    if (!channelData || channelData.length === 0) return null;

    const blockSize = Math.max(1, Math.floor(channelData.length / barCount));
    const rawPeaks: number[] = [];
    let maxPeak = 0.001;
    for (let i = 0; i < barCount; i += 1) {
      const start = i * blockSize;
      const end = Math.min(channelData.length, start + blockSize);
      let sumSq = 0;
      for (let j = start; j < end; j += 1) {
        const v = channelData[j] ?? 0;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, end - start));
      rawPeaks.push(rms);
      if (rms > maxPeak) maxPeak = rms;
    }

    const bars = rawPeaks.map((p) => Math.max(0.16, Math.min(1, p / maxPeak)));
    return {
      bars,
      durationSec: Number.isFinite(decoded.duration) ? decoded.duration : undefined,
    };
  } catch {
    return null;
  } finally {
    if (ctx) {
      void ctx.close().catch(() => undefined);
    }
  }
}
