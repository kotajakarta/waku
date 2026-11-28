import { describe, it, expect } from 'vitest';
import {
  renderAntiBanMessage,
  computeRandomDelayMs,
  isWithinActiveHours,
  computeTypingDurationMs,
  shuffleArray,
} from '../services/broadcastService.js';
import {
  buildAiPrompt,
  buildSafeRemoteSshCommand,
  validateAiCliCommand,
} from '../services/aiCliService.js';

describe('Broadcast Anti-Ban Engine & AI CLI Security', () => {
  it('replaces template variables, resolves spintax, and injects invisible uniqueness chars', () => {
    const template = '{Halo|Assalamualaikum} {{nama}}, nomor Anda {{nomor}}.';
    const out1 = renderAntiBanMessage(template, {
      name: 'Pak Ahmad',
      phone: '628123456789',
      useSpintax: true,
      useInvisibleChars: true,
      appendUniqueSuffix: false,
      recipientIndex: 0,
    });
    const out2 = renderAntiBanMessage(template, {
      name: 'Pak Ahmad',
      phone: '628123456789',
      useSpintax: true,
      useInvisibleChars: true,
      appendUniqueSuffix: false,
      recipientIndex: 1,
    });

    expect(out1).toMatch(/^(Halo|Assalamualaikum) Pak Ahmad, nomor Anda 628123456789\./);
    expect(out1).not.toContain('{{nama}}');
    expect(out1).not.toContain('{Halo|');
    // Unique zero-width invisible fingerprint ensures non-identical hashes
    expect(out1).not.toBe(out2);
  });

  it('computes bounded random delay in milliseconds', () => {
    for (let i = 0; i < 20; i++) {
      const ms = computeRandomDelayMs(3, 7);
      expect(ms).toBeGreaterThanOrEqual(3000);
      expect(ms).toBeLessThanOrEqual(7000);
    }
  });

  it('allows only allowlisted AI CLI binaries and rejects shell injection / dangerous commands', () => {
    expect(validateAiCliCommand('agy').ok).toBe(true);
    expect(validateAiCliCommand('claude').ok).toBe(true);
    expect(validateAiCliCommand('gemini').ok).toBe(true);
    expect(validateAiCliCommand('ollama').ok).toBe(true);
    expect(validateAiCliCommand('codex').ok).toBe(true);

    expect(validateAiCliCommand('bash').ok).toBe(false);
    expect(validateAiCliCommand('rm -rf /').ok).toBe(false);
    expect(validateAiCliCommand('claude; whoami').ok).toBe(false);
    expect(validateAiCliCommand('curl').ok).toBe(false);
  });

  it('builds fast no-reference prompt by default and includes knowledge base only when enabled', () => {
    const fastPrompt = buildAiPrompt({
      mode: 'reply',
      prompt: 'Jawab salam',
      systemPrompt: '',
      useKnowledgeBase: false,
      knowledgeBase: 'Harga paket A Rp 500.000',
      contextMessages: [],
    });
    expect(fastPrompt).toContain('tanpa menggunakan tool');
    expect(fastPrompt).not.toContain('Harga paket A Rp 500.000');

    const kbPrompt = buildAiPrompt({
      mode: 'reply',
      prompt: 'Berapa harga paket A?',
      systemPrompt: '',
      useKnowledgeBase: true,
      knowledgeBase: 'Harga paket A Rp 500.000',
      contextMessages: [],
    });
    expect(kbPrompt).toContain('Harga paket A Rp 500.000');
  });

  it('evaluates active quiet hours, typing duration bounds, and preserves items on shuffle', () => {
    expect(isWithinActiveHours(10, 8, 20)).toBe(true);
    expect(isWithinActiveHours(22, 8, 20)).toBe(false);
    expect(isWithinActiveHours(2, 22, 6)).toBe(true);
    expect(isWithinActiveHours(12, 22, 6)).toBe(false);

    expect(computeTypingDurationMs(5)).toBeGreaterThanOrEqual(1200);
    expect(computeTypingDurationMs(500)).toBeLessThanOrEqual(3500);

    const items = ['a', 'b', 'c', 'd', 'e'];
    const shuffled = shuffleArray(items);
    expect(shuffled).toHaveLength(items.length);
    expect(shuffled.sort()).toEqual(items);
  });

  it('builds safe remote SSH command reading prompt from stdin and rejects unsafe binary/args', () => {
    const cmd = buildSafeRemoteSshCommand('agy', ['--disable-slash-commands', '--effort', 'low', '-p']);
    expect(cmd).toContain('WAKU_PROMPT="$(cat)"');
    expect(cmd).toContain('agy --disable-slash-commands --effort low -p "$WAKU_PROMPT"');

    expect(() => buildSafeRemoteSshCommand('bash', ['-c'])).toThrow();
    expect(() => buildSafeRemoteSshCommand('agy', ['--effort', 'low;rm -rf /'])).toThrow();
  });
});
