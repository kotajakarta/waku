import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { X, Search, PhoneCall, Users } from 'lucide-react';
import { api, formatJidLabel } from '../lib/api';
import type { ChatItem, ContactItem } from '../types/wa';
import { Avatar } from './Avatar';

interface NewChatModalProps {
  deviceId: string;
  onClose: () => void;
  onStartChat: (chat: ChatItem) => void;
}

export function NewChatModal({ deviceId, onClose, onStartChat }: NewChatModalProps) {
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [manualPhone, setManualPhone] = useState('');

  useEffect(() => {
    setLoading(true);
    api
      .getContacts(deviceId)
      .then((res) => {
        const list = (res.results?.data ?? []).filter((c) =>
          c.jid.endsWith('@s.whatsapp.net')
        );
        setContacts(list);
      })
      .catch(() => setContacts([]))
      .finally(() => setLoading(false));
  }, [deviceId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return contacts.slice(0, 80);
    return contacts
      .filter((c) => c.name.toLowerCase().includes(q) || c.jid.toLowerCase().includes(q))
      .slice(0, 80);
  }, [contacts, query]);

  function handleManualSubmit(e: FormEvent): void {
    e.preventDefault();
    const cleaned = manualPhone.replace(/[^\d]/g, '');
    if (cleaned.length < 8) return;
    const jid = `${cleaned}@s.whatsapp.net`;
    onStartChat({
      jid,
      name: cleaned,
      last_message_time: new Date().toISOString(),
    });
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-2xl flex flex-col max-h-[80vh]">
        <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[var(--primary)]" />
            <h3 className="text-sm font-semibold">Mulai Percakapan Baru</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Manual Phone */}
        <form
          onSubmit={handleManualSubmit}
          className="p-3 border-b border-[var(--border-default)] flex gap-2"
        >
          <div className="relative flex-1">
            <PhoneCall className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={manualPhone}
              onChange={(e) => setManualPhone(e.target.value)}
              placeholder="Nomor tujuan (misal 628123456789)"
              className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-default)] pl-8 pr-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
            />
          </div>
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-medium text-xs cursor-pointer"
          >
            Mulai
          </button>
        </form>

        {/* Contact Search */}
        <div className="p-3 border-b border-[var(--border-default)]">
          <div className="relative">
            <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari di direktori kontak..."
              className="w-full rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)] pl-8 pr-3 py-1.5 text-xs outline-none focus:bg-[var(--bg-input)] focus:border-[var(--primary)]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-default)]/50">
          {loading ? (
            <div className="p-6 text-center text-xs text-[var(--text-muted)]">
              Memuat direktori kontak...
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-6 text-center text-xs text-[var(--text-muted)]">
              Kontak tidak ditemukan.
            </div>
          ) : (
            filtered.map((contact) => {
              const label = formatJidLabel(contact.jid, contact.name);
              return (
                <button
                  key={contact.jid}
                  type="button"
                  onClick={() => {
                    onStartChat({
                      jid: contact.jid,
                      name: label,
                      last_message_time: new Date().toISOString(),
                    });
                    onClose();
                  }}
                  className="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-[var(--bg-hover)] text-left transition cursor-pointer"
                >
                  <Avatar deviceId={deviceId} jid={contact.jid} name={label} size="sm" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">{label}</div>
                    <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                      {contact.jid.replace(/@.+$/, '')}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
