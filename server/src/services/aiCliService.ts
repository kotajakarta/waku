import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { Client as SshClient, type ConnectConfig } from 'ssh2';

export interface AiCliPreset {
  id: string;
  label: string;
  command: string;
  defaultArgs: string[];
  description: string;
}

export const AI_CLI_PRESETS: AiCliPreset[] = [
  {
    id: 'agy',
    label: 'Antigravity CLI (agy — Cepat)',
    command: 'agy',
    defaultArgs: ['--disable-slash-commands', '--effort', 'low', '-p'],
    description: 'Antigravity CLI mode cepat (--effort low, non-interaktif)',
  },
  {
    id: 'claude',
    label: 'Claude Code CLI (claude — Haiku Cepat)',
    command: 'claude',
    defaultArgs: ['--model', 'haiku', '-p'],
    description: 'Claude Code CLI model Haiku untuk balasan cepat (-p)',
  },
  {
    id: 'gemini',
    label: 'Gemini CLI (gemini)',
    command: 'gemini',
    defaultArgs: ['-p'],
    description: 'Google Gemini CLI mode prompt langsung (-p)',
  },
  {
    id: 'codex',
    label: 'OpenAI Codex CLI (codex)',
    command: 'codex',
    defaultArgs: ['exec'],
    description: 'Codex CLI mode eksekusi prompt',
  },
  {
    id: 'ollama',
    label: 'Ollama Local LLM (ollama)',
    command: 'ollama',
    defaultArgs: ['run', 'llama3.2'],
    description: 'Model LLM lokal melalui Ollama',
  },
];

const ALLOWED_BINARIES = new Set(['agy', 'claude', 'gemini', 'ollama', 'codex']);
const SAFE_ARG_REGEX = /^[a-zA-Z0-9._:@/=+-]+$/;

export function validateAiCliCommand(command: string): { ok: boolean; reason?: string } {
  const trimmed = command.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Command is required' };
  }
  if (/[\s;&|`$<>()\\'"\r\n]/.test(trimmed)) {
    return { ok: false, reason: 'Command contains disallowed shell characters' };
  }
  const base = path.posix.basename(trimmed.replace(/\\/g, '/')).replace(/\.exe$/i, '').toLowerCase();
  if (!ALLOWED_BINARIES.has(base)) {
    return {
      ok: false,
      reason: `Binary "${base}" is not in allowlist (${Array.from(ALLOWED_BINARIES).join(', ')})`,
    };
  }
  return { ok: true };
}

export function validateAiCliArgs(args: string[]): { ok: boolean; reason?: string } {
  if (args.length > 10) {
    return { ok: false, reason: 'Too many CLI arguments (max 10)' };
  }
  for (const arg of args) {
    if (!SAFE_ARG_REGEX.test(arg) || arg.length > 80) {
      return { ok: false, reason: `Unsafe CLI argument: "${arg}"` };
    }
  }
  return { ok: true };
}

export async function detectAvailableAiClis(): Promise<Array<{ command: string; available: boolean }>> {
  const results: Array<{ command: string; available: boolean }> = [];
  for (const bin of ALLOWED_BINARIES) {
    const available = await new Promise<boolean>((resolve) => {
      const checker = process.platform === 'win32' ? 'where' : 'which';
      const child = spawn(checker, [bin], { shell: false });
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    });
    results.push({ command: bin, available });
  }
  return results;
}

export interface BuildAiPromptOptions {
  mode: 'reply' | 'rewrite' | 'spintax' | 'custom';
  prompt: string;
  systemPrompt: string;
  useKnowledgeBase: boolean;
  knowledgeBase: string;
  contextMessages: Array<{ sender: string; text: string }>;
}

export function buildAiPrompt(opts: BuildAiPromptOptions): string {
  const modeInstructions: Record<BuildAiPromptOptions['mode'], string> = {
    reply:
      'Buat draf balasan WhatsApp yang sopan, singkat, dan natural dalam Bahasa Indonesia. Keluarkan HANYA teks balasannya tanpa pembuka/penjelasan.',
    rewrite:
      'Rapikan teks pesan berikut agar lebih sopan, jelas, dan profesional dalam Bahasa Indonesia. Keluarkan HANYA hasil teks akhirnya.',
    spintax:
      'Ubah pesan berikut agar memiliki variasi spintax {opsi1|opsi2|opsi3} pada salam dan beberapa frasa agar aman dari anti-spam broadcast, tetap pertahankan variabel {{nama}} jika ada. Keluarkan HANYA teks hasilnya.',
    custom: 'Jawab dengan ringkas, jelas, dan langsung pada inti dalam Bahasa Indonesia.',
  };

  const parts: string[] = [
    'ATURAN WAJIB: Jawab langsung dan cepat tanpa menggunakan tool, tanpa membaca file, dan tanpa mencari rujukan eksternal.',
  ];

  if (opts.systemPrompt.trim()) {
    parts.push(opts.systemPrompt.trim());
  }

  parts.push(modeInstructions[opts.mode]);

  if (opts.useKnowledgeBase && opts.knowledgeBase.trim()) {
    parts.push(
      `Gunakan HANYA informasi rujukan berikut untuk menjawab dengan akurat (jangan mengarang di luar data ini):\n---\n${opts.knowledgeBase.trim()}\n---`
    );
  }

  if (opts.contextMessages.length > 0) {
    const transcript = opts.contextMessages
      .map((m) => `${m.sender}: ${m.text}`)
      .join('\n');
    parts.push(`Konteks percakapan terakhir:\n${transcript}`);
  }

  parts.push(`Permintaan:\n${opts.prompt}`);
  return parts.join('\n\n');
}

export function buildSafeRemoteSshCommand(command: string, args: string[]): string {
  const cmdCheck = validateAiCliCommand(command);
  if (!cmdCheck.ok) {
    throw new Error(cmdCheck.reason ?? 'Invalid AI CLI command');
  }
  const argsCheck = validateAiCliArgs(args);
  if (!argsCheck.ok) {
    throw new Error(argsCheck.reason ?? 'Invalid AI CLI arguments');
  }

  const cleanCmd = command.trim();
  const cmdWithArgs = [cleanCmd, ...args].join(' ');
  const pathInit =
    'export PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:/usr/local/bin:$PATH"';
  return `${pathInit}; cd /tmp && WAKU_PROMPT="$(cat)" && ${cmdWithArgs} "$WAKU_PROMPT"`;
}

export interface RunAiCliSshOptions {
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'private_key';
  secret: string;
  passphrase?: string;
  command: string;
  args: string[];
  prompt: string;
  timeoutSec: number;
}

function buildSshConnectConfig(opts: {
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'private_key';
  secret: string;
  passphrase?: string;
}): ConnectConfig {
  const cfg: ConnectConfig = {
    host: opts.host,
    port: opts.port,
    username: opts.username,
    readyTimeout: 12_000,
  };
  if (opts.authType === 'private_key') {
    cfg.privateKey = opts.secret;
    if (opts.passphrase) cfg.passphrase = opts.passphrase;
  } else {
    cfg.password = opts.secret;
  }
  return cfg;
}

export async function runAiCliViaSsh(opts: RunAiCliSshOptions): Promise<string> {
  const remoteCmd = buildSafeRemoteSshCommand(opts.command, opts.args);
  const timeoutMs = Math.min(Math.max(opts.timeoutSec, 5), 120) * 1000;
  const maxBytes = 64 * 1024;

  return new Promise<string>((resolve, reject) => {
    const conn = new SshClient();
    let stdout = '';
    let stderr = '';
    let finished = false;

    const done = (err: Error | null, output?: string): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        conn.end();
      } catch {
        // Ignore close errors
      }
      if (err) {
        reject(err);
      } else {
        resolve(output ?? '');
      }
    };

    const timer = setTimeout(() => {
      done(new Error(`AI CLI (SSH) timeout setelah ${opts.timeoutSec} detik`));
    }, timeoutMs);

    conn.on('error', (err) => {
      done(new Error(`Koneksi SSH gagal: ${err.message}`));
    });

    conn.on('ready', () => {
      conn.exec(remoteCmd, (execErr, stream) => {
        if (execErr) {
          done(new Error(`Gagal menjalankan AI CLI via SSH: ${execErr.message}`));
          return;
        }

        stream.on('data', (chunk: Buffer) => {
          if (stdout.length < maxBytes) {
            stdout += chunk.toString('utf8');
          }
        });

        stream.stderr.on('data', (chunk: Buffer) => {
          if (stderr.length < maxBytes) {
            stderr += chunk.toString('utf8');
          }
        });

        stream.on('close', (code: number | null) => {
          const cleaned = stripAnsi(stdout).trim();
          if (code === 0 && cleaned) {
            done(null, cleaned);
          } else {
            const cleanErr = stripAnsi(stderr)
              .split('\n')
              .filter((line) => !line.includes('True color (24-bit)'))
              .join('\n')
              .trim();
            done(new Error(`AI CLI (SSH) gagal: ${(cleanErr || `Exit code ${String(code)}`).slice(0, 600)}`));
          }
        });

        stream.end(opts.prompt, 'utf8');
      });
    });

    conn.connect(buildSshConnectConfig(opts));
  });
}

export async function testAiSshConnection(opts: {
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'private_key';
  secret: string;
  passphrase?: string;
  command: string;
}): Promise<{ ok: boolean; binaryPath: string }> {
  const cmdCheck = validateAiCliCommand(opts.command);
  if (!cmdCheck.ok) {
    throw new Error(cmdCheck.reason ?? 'Invalid AI CLI command');
  }
  const cleanCmd = opts.command.trim();
  const checkCmd =
    `export PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:/usr/local/bin:$PATH"; command -v ${cleanCmd}`;

  return new Promise<{ ok: boolean; binaryPath: string }>((resolve, reject) => {
    const conn = new SshClient();
    let stdout = '';
    let stderr = '';
    let finished = false;

    const done = (err: Error | null, res?: { ok: boolean; binaryPath: string }): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        conn.end();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(res!);
    };

    const timer = setTimeout(() => {
      done(new Error('Timeout koneksi SSH (15 detik)'));
    }, 15_000);

    conn.on('error', (err) => done(new Error(`Koneksi SSH gagal: ${err.message}`)));

    conn.on('ready', () => {
      conn.exec(checkCmd, (execErr, stream) => {
        if (execErr) {
          done(new Error(`SSH exec gagal: ${execErr.message}`));
          return;
        }
        stream.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        stream.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        stream.on('close', (code: number | null) => {
          const binPath = stdout.trim();
          if (code === 0 && binPath) {
            done(null, { ok: true, binaryPath: binPath });
          } else {
            done(
              new Error(
                stderr.trim() || `SSH terhubung, tetapi binary "${cleanCmd}" tidak ditemukan di PATH server remote`
              )
            );
          }
        });
      });
    });

    conn.connect(buildSshConnectConfig(opts));
  });
}

export interface RunAiCliOptions {
  command: string;
  args: string[];
  prompt: string;
  timeoutSec: number;
}

function stripAnsi(input: string): string {
  return input.replace(/\x1b\[[0-9;]*m/g, '');
}

export async function runAiCliPrompt(opts: RunAiCliOptions): Promise<string> {
  const cmdCheck = validateAiCliCommand(opts.command);
  if (!cmdCheck.ok) {
    throw new Error(cmdCheck.reason ?? 'Invalid AI CLI command');
  }
  const argsCheck = validateAiCliArgs(opts.args);
  if (!argsCheck.ok) {
    throw new Error(argsCheck.reason ?? 'Invalid AI CLI arguments');
  }

  const finalArgs = [...opts.args, opts.prompt];
  const timeoutMs = Math.min(Math.max(opts.timeoutSec, 5), 120) * 1000;
  const maxBytes = 64 * 1024;

  return new Promise<string>((resolve, reject) => {
    const cleanEnv: NodeJS.ProcessEnv = { ...process.env, COLORTERM: 'truecolor' };
    delete cleanEnv.FORCE_COLOR;
    delete cleanEnv.NO_COLOR;

    const child = spawn(opts.command, finalArgs, {
      shell: false,
      cwd: os.tmpdir(),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: cleanEnv,
    });

    let stdout = '';
    let stderr = '';
    let finished = false;

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        child.kill('SIGTERM');
        reject(new Error(`AI CLI timeout setelah ${opts.timeoutSec} detik`));
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < maxBytes) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < maxBytes) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        reject(new Error(`Gagal menjalankan CLI "${opts.command}": ${err.message}`));
      }
    });

    child.on('close', (code) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        const cleaned = stripAnsi(stdout).trim();
        if (code === 0 && cleaned) {
          resolve(cleaned);
        } else {
          const cleanErr = stripAnsi(stderr)
            .split('\n')
            .filter((line) => !line.includes('True color (24-bit)'))
            .join('\n')
            .trim();
          const errDetail = cleanErr || `Exit code ${String(code)}`;
          reject(new Error(`AI CLI gagal: ${errDetail.slice(0, 600)}`));
        }
      }
    });
  });
}
