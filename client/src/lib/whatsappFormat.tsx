import { Fragment, type ReactNode } from 'react';

const CODE_BLOCK_RE = /```([\s\S]+?)```/g;
const INLINE_TOKEN_RE =
  /(https?:\/\/[^\s<>"'`]+|`[^`\n]+`|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;

function trimTrailingPunctuation(url: string): { cleanUrl: string; trailing: string } {
  let cleanUrl = url;
  let trailing = '';
  while (cleanUrl.length > 0 && /[.,!?;:)\]]$/.test(cleanUrl)) {
    const last = cleanUrl.slice(-1);
    if (last === ')' && cleanUrl.includes('(')) break;
    trailing = last + trailing;
    cleanUrl = cleanUrl.slice(0, -1);
  }
  return { cleanUrl, trailing };
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function renderInlineSegment(segment: string, keyPrefix: string, isOut: boolean): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  INLINE_TOKEN_RE.lastIndex = 0;

  while ((match = INLINE_TOKEN_RE.exec(segment)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(segment.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${match.index}`;

    if (token.startsWith('http://') || token.startsWith('https://')) {
      const { cleanUrl, trailing } = trimTrailingPunctuation(token);
      if (isSafeHttpUrl(cleanUrl)) {
        nodes.push(
          <a
            key={key}
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={`underline break-all ${
              isOut
                ? 'text-orange-200 hover:text-white'
                : 'text-[var(--primary)] hover:opacity-80'
            }`}
          >
            {cleanUrl}
          </a>
        );
        if (trailing) nodes.push(trailing);
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      nodes.push(
        <code
          key={key}
          className={`px-1 py-0.5 rounded font-mono text-[12.5px] ${
            isOut ? 'bg-black/25 text-orange-100' : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
          }`}
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {token.slice(1, -1)}
        </strong>
      );
    } else if (token.startsWith('_') && token.endsWith('_') && token.length > 2) {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('~') && token.endsWith('~') && token.length > 2) {
      nodes.push(
        <del key={key} className="line-through opacity-85">
          {token.slice(1, -1)}
        </del>
      );
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < segment.length) {
    nodes.push(segment.slice(lastIndex));
  }

  return nodes;
}

export function renderWhatsAppText(text: string, isOut = false): ReactNode {
  if (!text) return null;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  CODE_BLOCK_RE.lastIndex = 0;

  while ((match = CODE_BLOCK_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const plain = text.slice(lastIndex, match.index);
      parts.push(
        <Fragment key={`seg-${lastIndex}`}>
          {renderInlineSegment(plain, `inl-${lastIndex}`, isOut)}
        </Fragment>
      );
    }
    parts.push(
      <pre
        key={`pre-${match.index}`}
        className={`my-1.5 p-2 rounded-md font-mono text-xs overflow-x-auto whitespace-pre-wrap ${
          isOut ? 'bg-black/25 text-orange-100' : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
        }`}
      >
        {match[1].replace(/^\n|\n$/g, '')}
      </pre>
    );
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    const rest = text.slice(lastIndex);
    parts.push(
      <Fragment key={`seg-${lastIndex}`}>
        {renderInlineSegment(rest, `inl-${lastIndex}`, isOut)}
      </Fragment>
    );
  }

  return parts;
}
