import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { EMOJI_CATEGORIES } from '../lib/emojiCatalog';

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  onClose: () => void;
}

export function EmojiPicker({ onSelect, onClose }: EmojiPickerProps) {
  const [activeCategory, setActiveCategory] = useState(EMOJI_CATEGORIES[0]!.id);
  const [query, setQuery] = useState('');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      const seen = new Set<string>();
      const matches: string[] = [];
      for (const cat of EMOJI_CATEGORIES) {
        for (const entry of cat.items) {
          if (!seen.has(entry.char) && entry.keywords.toLowerCase().includes(q)) {
            seen.add(entry.char);
            matches.push(entry.char);
          }
        }
      }
      return matches;
    }
    const found = EMOJI_CATEGORIES.find((c) => c.id === activeCategory) ?? EMOJI_CATEGORIES[0]!;
    return found.items.map((i) => i.char);
  }, [activeCategory, query]);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute bottom-24 left-4 z-30 w-72 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-xl overflow-hidden"
    >
      <div className="p-2 border-b border-[var(--border-default)] flex items-center gap-1.5">
        <div className="flex-1 flex items-center bg-[var(--bg-subtle)] rounded-md px-2 py-1 border border-[var(--border-default)]">
          <Search className="h-3.5 w-3.5 text-[var(--text-muted)] mr-1.5 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari emoji (cth: terima kasih)..."
            className="bg-transparent text-xs outline-none w-full placeholder:text-[var(--text-muted)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup emoji"
          className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {!query && (
        <div className="flex items-center border-b border-[var(--border-default)] bg-[var(--bg-subtle)]/50 px-1.5 py-1 gap-1">
          {EMOJI_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              title={cat.label}
              onClick={() => setActiveCategory(cat.id)}
              className={`flex-1 py-1 rounded-md text-sm transition cursor-pointer ${
                activeCategory === cat.id
                  ? 'bg-[var(--primary-soft)] ring-1 ring-[var(--primary-border)]'
                  : 'hover:bg-[var(--bg-hover)] opacity-75 hover:opacity-100'
              }`}
            >
              {cat.icon}
            </button>
          ))}
        </div>
      )}

      <div className="p-2 h-48 overflow-y-auto grid grid-cols-8 gap-1 content-start">
        {items.length === 0 ? (
          <div className="col-span-8 text-center py-8 text-xs text-[var(--text-muted)]">
            Emoji tidak ditemukan
          </div>
        ) : (
          items.map((char) => (
            <button
              key={char}
              type="button"
              onClick={() => onSelect(char)}
              className="h-8 w-8 rounded-md hover:bg-[var(--bg-hover)] text-lg flex items-center justify-center cursor-pointer transition hover:scale-110"
            >
              {char}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
