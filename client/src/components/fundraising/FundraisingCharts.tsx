import { useState } from 'react';
import { formatCompactRupiah, formatRupiah } from './formatters';

interface TrendPoint {
  period: string;
  totalAmount: number;
  count: number;
}

interface PaymentMethodRow {
  method: string;
  totalAmount: number;
  count: number;
}

const METHOD_LABELS: Record<string, string> = {
  TRANSFER: 'Transfer Bank',
  QRIS: 'QRIS',
  CASH: 'Tunai',
  EWALLET: 'E-Wallet',
  LAINNYA: 'Lainnya',
};

export function DonationTrendChart({ data }: { data: TrendPoint[] }) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="h-52 flex items-center justify-center text-xs text-[var(--text-muted)]">
        Belum ada data tren donasi pada periode ini.
      </div>
    );
  }

  const maxVal = Math.max(...data.map((d) => d.totalAmount), 1);
  const chartHeight = 168;
  const chartWidth = Math.max(360, data.length * 44);
  const barWidth = Math.min(28, Math.max(12, Math.floor((chartWidth - 32) / data.length) - 10));
  const stepX = (chartWidth - 24) / data.length;
  const active = hoveredIdx !== null ? data[hoveredIdx] : null;

  return (
    <div className="space-y-2">
      <div className="h-5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
        <span>
          {active ? (
            <>
              Periode <strong className="text-[var(--text-primary)]">{active.period}</strong>:{' '}
              <strong className="text-[var(--primary)] tabular-nums">
                {formatRupiah(active.totalAmount)}
              </strong>{' '}
              ({active.count} transaksi)
            </>
          ) : (
            'Arahkan kursor pada batang untuk detail nominal'
          )}
        </span>
        <span className="tabular-nums">Puncak: {formatCompactRupiah(maxVal)}</span>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight + 28}`}
          className="w-full h-52 min-w-[360px]"
          role="img"
          aria-label="Grafik tren donasi"
        >
          {/* Horizontal guide lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = 10 + chartHeight * (1 - ratio);
            return (
              <line
                key={ratio}
                x1={8}
                y1={y}
                x2={chartWidth - 8}
                y2={y}
                stroke="var(--border-default)"
                strokeDasharray={ratio === 0 ? undefined : '3 3'}
                strokeWidth={1}
              />
            );
          })}

          {data.map((pt, i) => {
            const h = Math.max(3, Math.round((pt.totalAmount / maxVal) * (chartHeight - 8)));
            const x = 12 + i * stepX + (stepX - barWidth) / 2;
            const y = 10 + chartHeight - h;
            const isHovered = hoveredIdx === i;
            const label = pt.period.length === 10 ? pt.period.slice(5) : pt.period;
            return (
              <g
                key={pt.period}
                onMouseEnter={() => setHoveredIdx(i)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={h}
                  rx={4}
                  fill="var(--primary)"
                  opacity={hoveredIdx === null || isHovered ? 0.92 : 0.45}
                />
                {(data.length <= 14 || i % Math.ceil(data.length / 10) === 0 || isHovered) && (
                  <text
                    x={x + barWidth / 2}
                    y={chartHeight + 24}
                    textAnchor="middle"
                    fontSize={10}
                    fill="var(--text-muted)"
                  >
                    {label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function PaymentMethodBreakdown({ items }: { items: PaymentMethodRow[] }) {
  const total = items.reduce((s, x) => s + x.totalAmount, 0);
  if (items.length === 0 || total <= 0) {
    return (
      <div className="text-xs text-[var(--text-muted)] py-8 text-center">
        Belum ada data metode pembayaran.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const pct = Math.round((item.totalAmount / total) * 1000) / 10;
        return (
          <div key={item.method} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--text-primary)]">
                {METHOD_LABELS[item.method] ?? item.method}
              </span>
              <span className="tabular-nums text-[var(--text-secondary)]">
                {formatRupiah(item.totalAmount)}{' '}
                <span className="text-[11px] text-[var(--text-muted)]">
                  ({pct}% · {item.count}x)
                </span>
              </span>
            </div>
            <div className="h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--primary)] transition-all"
                style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
