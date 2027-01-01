import { useId, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PieChart as PieChartIcon, TrendingUp } from 'lucide-react';
import clsx from 'clsx';
import type { AllocationSlice, Period } from '../lib/finance';
import { PERIODS } from '../lib/finance';
import { formatCurrency, formatDate, formatPercent } from '../lib/format';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { EmptyState } from './ui';

export interface SeriesPoint {
  date: string;
  value: number;
}

function compactAxisCurrency(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value / 1_000_000)} M€`;
  if (Math.abs(value) >= 1_000) return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value / 1_000)} k€`;
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value)} €`;
}

function formatAxisDate(date: string, period: Period): string {
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  if (period === '5y' || period === 'max') {
    return new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' }).format(parsed);
  }
  return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(parsed);
}

// ---------------------------------------------------------------------------
// Courbe d'évolution (patrimoine ou portefeuille)
// ---------------------------------------------------------------------------

interface EvolutionTooltipProps {
  active?: boolean;
  payload?: Array<{ value?: number; payload?: SeriesPoint }>;
  accentColor: string;
}

function EvolutionTooltip({ active, payload, accentColor }: EvolutionTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;
  return (
    <div className="rounded-2xl border border-white/[0.09] bg-[#14141b]/95 px-4 py-3 shadow-2xl backdrop-blur-xl">
      <p className="text-[11px] font-medium uppercase tracking-wider text-muted">{formatDate(point.date, 'long')}</p>
      <p className="tabular mt-1 text-sm font-semibold" style={{ color: accentColor }}>
        {formatCurrency(point.value)}
      </p>
    </div>
  );
}

export function EvolutionChart({
  title,
  subtitle,
  data,
  period,
  onPeriodChange,
  emptyTitle,
  emptyDescription,
  emptyAction,
  tone = 'accent',
  embedded = false,
}: {
  title: string;
  subtitle?: string;
  data: SeriesPoint[];
  period: Period;
  onPeriodChange: (period: Period) => void;
  emptyTitle: string;
  emptyDescription: string;
  emptyAction?: React.ReactNode;
  tone?: 'accent' | 'positive';
  embedded?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const gradientId = `evo-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const strokeColor = tone === 'positive' ? '#22C55E' : 'rgb(var(--accent-bright))';
  const hasEnoughData = data.length >= 2;

  return (
    <section className={clsx('flex h-full flex-col', !embedded && 'card p-5 sm:p-7')}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h2 className="section-title">{title}</h2>
          {subtitle && <p className="mt-1 text-xs leading-relaxed text-muted">{subtitle}</p>}
        </div>
        <div className="no-scrollbar -mx-1 flex shrink-0 gap-1.5 overflow-x-auto px-1" role="group" aria-label="Période affichée">
          {PERIODS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onPeriodChange(item.id)}
              aria-pressed={period === item.id}
              className={clsx('chip shrink-0 px-2.5 py-1', period === item.id && 'chip-active')}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {hasEnoughData ? (
        <div className="mt-6 h-[290px] w-full sm:h-[340px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity={0.34} />
                  <stop offset="55%" stopColor={strokeColor} stopOpacity={0.1} />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="rgba(255,255,255,0.055)" strokeDasharray="3 6" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={(value: string) => formatAxisDate(value, period)}
                tickLine={false}
                axisLine={false}
                tick={{ fill: '#9CA3AF', fontSize: 11 }}
                interval="preserveStartEnd"
                minTickGap={period === '5y' || period === 'max' ? 26 : 16}
                dy={8}
              />
              <YAxis
                tickFormatter={(value: number) => compactAxisCurrency(value)}
                tickLine={false}
                axisLine={false}
                tick={{ fill: '#9CA3AF', fontSize: 11 }}
                width={62}
                domain={['auto', 'auto']}
              />
              <Tooltip
                content={<EvolutionTooltip accentColor={tone === 'positive' ? '#22C55E' : '#FF6B81'} />}
                cursor={{ stroke: 'rgba(255,255,255,0.16)', strokeDasharray: '4 4' }}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke={strokeColor}
                strokeWidth={2.2}
                fill={`url(#${gradientId})`}
                dot={false}
                activeDot={{ r: 4.5, fill: strokeColor, stroke: '#09090D', strokeWidth: 2 }}
                isAnimationActive={!reduceMotion}
                animationDuration={650}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center">
          <EmptyState icon={TrendingUp} title={emptyTitle} description={emptyDescription} action={emptyAction} compact className="max-w-md py-10" />
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Mini-courbe pour les cartes d'indicateurs
// ---------------------------------------------------------------------------

export function Sparkline({ data, tone = 'accent' }: { data: SeriesPoint[]; tone?: 'accent' | 'positive' | 'negative' }) {
  const reduceMotion = useReducedMotion();
  const gradientId = `spark-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  if (data.length < 2) return null;
  const color = tone === 'positive' ? '#22C55E' : tone === 'negative' ? '#EF4444' : 'rgb(var(--accent-bright))';
  return (
    <div className="h-12 w-full" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.3} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={1.8}
            fill={`url(#${gradientId})`}
            dot={false}
            isAnimationActive={!reduceMotion}
            animationDuration={550}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mini-courbe de flux pour la fiche d’un actif
// ---------------------------------------------------------------------------

export function AssetFlowChart({ data, height = 180 }: { data: SeriesPoint[]; height?: number }) {
  const reduceMotion = useReducedMotion();
  const gradientId = `flow-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  if (data.length < 2) return null;
  const strokeColor = 'rgb(var(--accent-bright))';
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity={0.34} />
              <stop offset="100%" stopColor={strokeColor} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgba(255,255,255,0.055)" strokeDasharray="3 6" vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(value: string) => formatAxisDate(value, '1y')}
            tickLine={false}
            axisLine={false}
            tick={{ fill: '#9CA3AF', fontSize: 10 }}
            interval="preserveStartEnd"
            minTickGap={20}
            dy={6}
          />
          <YAxis
            tickFormatter={(value: number) => compactAxisCurrency(value)}
            tickLine={false}
            axisLine={false}
            tick={{ fill: '#9CA3AF', fontSize: 10 }}
            width={54}
            domain={['auto', 'auto']}
          />
          <Tooltip
            content={<EvolutionTooltip accentColor="#FF6B81" />}
            cursor={{ stroke: 'rgba(255,255,255,0.16)', strokeDasharray: '4 4' }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke={strokeColor}
            strokeWidth={2}
            fill={`url(#${gradientId})`}
            dot={false}
            isAnimationActive={!reduceMotion}
            animationDuration={550}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Répartition du patrimoine (diagramme interactif)
// ---------------------------------------------------------------------------

interface AllocationTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: AllocationSlice }>;
}

function AllocationTooltip({ active, payload }: AllocationTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const slice = payload[0]?.payload;
  if (!slice) return null;
  return (
    <div className="rounded-2xl border border-white/[0.09] bg-[#14141b]/95 px-4 py-3 shadow-2xl backdrop-blur-xl">
      <p className="text-xs font-semibold text-ink">{slice.label}</p>
      <p className="tabular mt-1 text-sm font-semibold text-ink">{formatCurrency(slice.value)}</p>
      <p className="tabular mt-0.5 text-[11px] text-muted">{formatPercent(slice.share, { signed: false, decimals: 1 })} des actifs</p>
    </div>
  );
}

export function AllocationChart({
  data,
  total,
  emptyDescription = 'Ajoutez un actif pour voir la répartition de votre patrimoine.',
}: {
  data: AllocationSlice[];
  total: number;
  emptyDescription?: string;
}) {
  const reduceMotion = useReducedMotion();
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const activeIndex = hovered ?? pinned;

  if (data.length === 0) {
    return <EmptyState icon={PieChartIcon} title="Aucune répartition à afficher" description={emptyDescription} compact className="py-10" />;
  }

  return (
    <div className="flex flex-1 flex-col">
      <div className="relative mx-auto h-[250px] w-full max-w-[320px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip
              content={<AllocationTooltip />}
              offset={14}
              allowEscapeViewBox={{ x: true, y: true }}
              wrapperStyle={{ pointerEvents: 'none', zIndex: 30, outline: 'none' }}
            />
            <Pie
              data={data}
              dataKey="value"
              nameKey="label"
              cx="50%"
              cy="50%"
              innerRadius="64%"
              outerRadius="86%"
              paddingAngle={2.5}
              cornerRadius={5}
              stroke="#19191F"
              strokeWidth={2}
              isAnimationActive={!reduceMotion}
              animationDuration={650}
              onMouseEnter={(_, index) => setHovered(index)}
              onMouseLeave={() => setHovered(null)}
              onClick={(_, index) => setPinned((previous) => (previous === index ? null : index))}
            >
              {data.map((slice, index) => (
                <Cell
                  key={slice.category}
                  fill={slice.color}
                  opacity={activeIndex === null || activeIndex === index ? 1 : 0.32}
                  className="cursor-pointer outline-none transition-opacity duration-200"
                />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
          <p className="max-w-full truncate text-[11px] font-medium uppercase tracking-wider text-muted">Actifs</p>
          <p className="tabular mt-1 max-w-full truncate text-xl font-semibold tracking-tight text-ink">
            {formatCurrency(total, { compact: total >= 1_000_000, decimals: 0 })}
          </p>
          <p className="tabular mt-0.5 text-[11px] text-muted">100 %</p>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-x-3 gap-y-1" role="group" aria-label="Catégories du patrimoine">
        {data.map((slice, index) => {
          const isActive = activeIndex === index;
          return (
            <button
              key={slice.category}
              type="button"
              onMouseEnter={() => setHovered(index)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(index)}
              onBlur={() => setHovered(null)}
              onClick={() => setPinned((previous) => (previous === index ? null : index))}
              aria-pressed={pinned === index}
              className={clsx(
                'flex min-w-0 items-center justify-between gap-2 rounded-full px-2.5 py-1.5 text-left text-xs transition-all duration-200 focus-visible:ring-2 focus-visible:ring-accent/50',
                isActive ? 'bg-white/[0.07] text-ink' : 'text-muted hover:bg-white/[0.04] hover:text-ink',
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: slice.color }} aria-hidden="true" />
                <span className="truncate">{slice.label}</span>
              </span>
              <span className="tabular shrink-0 text-[11px]">{formatPercent(slice.share, { signed: false, decimals: 0 })}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-3 px-2 text-[11px] leading-relaxed text-muted/70">Survolez une part ou une catégorie : la bulle d’information suit le curseur.</p>
    </div>
  );
}
