export function normalizeCanonicalPhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const beforeAt = trimmed.split('@')[0] ?? '';
  const beforeDevice = beforeAt.split(':')[0] ?? '';
  const digits = beforeDevice.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length >= 9) {
    return `62${digits.slice(1)}`;
  }
  if (digits.startsWith('8') && digits.length >= 8) {
    return `62${digits}`;
  }
  return digits;
}

export function toCanonicalWhatsAppJid(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@') && !trimmed.toLowerCase().endsWith('@s.whatsapp.net')) {
    return trimmed;
  }
  const canonical = normalizeCanonicalPhone(trimmed);
  return canonical ? `${canonical}@s.whatsapp.net` : trimmed;
}
