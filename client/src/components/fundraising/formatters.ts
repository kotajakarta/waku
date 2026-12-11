const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
});

const numberFormatter = new Intl.NumberFormat('id-ID');

const shortDateFormatter = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

export function formatRupiah(amount: number): string {
  return idrFormatter.format(Number.isFinite(amount) ? amount : 0);
}

export function formatCompactRupiah(amount: number): string {
  if (!Number.isFinite(amount)) return 'Rp 0';
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}Rp ${(abs / 1_000_000_000).toFixed(abs >= 10_000_000_000 ? 1 : 2)} M`;
  }
  if (abs >= 1_000_000) {
    return `${sign}Rp ${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)} Jt`;
  }
  if (abs >= 1_000) {
    return `${sign}Rp ${Math.round(abs / 1_000)} Rb`;
  }
  return idrFormatter.format(amount);
}

export function formatNumber(n: number): string {
  return numberFormatter.format(Number.isFinite(n) ? n : 0);
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return shortDateFormatter.format(d);
}

export function formatDonorDisplay(name: string, sapaan?: string | null): string {
  const cleanName = name.trim();
  const cleanSapaan = sapaan?.trim() || '';
  if (!cleanSapaan) return cleanName;
  if (/^(bapak|ibu)\b/i.test(cleanName)) return cleanName;
  return `${cleanSapaan} ${cleanName}`;
}
