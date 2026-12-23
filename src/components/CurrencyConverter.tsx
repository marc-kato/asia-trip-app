import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Coins, RefreshCw } from 'lucide-react';
import type { City } from '../data/types';

type CurrencyCode = 'HKD' | 'MOP' | 'LAK' | 'THB' | 'PHP' | 'JPY' | 'TWD' | 'VND' | 'SGD';

interface CurrencyMeta {
  code: CurrencyCode;
  name: string;
  symbol: string;
  defaultPerUsd: number;
  presets: number[];
  zeroDecimals?: boolean;
}

const CORE_CURRENCIES: CurrencyCode[] = ['HKD', 'MOP', 'LAK', 'THB'];
const EXTRA_CURRENCIES: CurrencyCode[] = ['PHP', 'JPY', 'TWD', 'VND', 'SGD'];
const ALL_CURRENCIES: CurrencyCode[] = [...CORE_CURRENCIES, ...EXTRA_CURRENCIES];

const CURRENCIES: Record<CurrencyCode, CurrencyMeta> = {
  HKD: { code: 'HKD', name: 'Hong Kong Dollar', symbol: 'HK$', defaultPerUsd: 7.78, presets: [50, 100, 300, 500] },
  MOP: { code: 'MOP', name: 'Macau Pataca', symbol: 'MOP$', defaultPerUsd: 8.01, presets: [50, 100, 300, 500] },
  LAK: { code: 'LAK', name: 'Lao Kip', symbol: '₭', defaultPerUsd: 21800, presets: [20000, 50000, 100000, 250000], zeroDecimals: true },
  THB: { code: 'THB', name: 'Thai Baht', symbol: '฿', defaultPerUsd: 34.5, presets: [100, 200, 500, 1000] },
  PHP: { code: 'PHP', name: 'Philippine Peso', symbol: '₱', defaultPerUsd: 58.0, presets: [200, 500, 1000, 2000] },
  JPY: { code: 'JPY', name: 'Japanese Yen', symbol: '¥', defaultPerUsd: 152, presets: [500, 1000, 3000, 5000], zeroDecimals: true },
  TWD: { code: 'TWD', name: 'New Taiwan Dollar', symbol: 'NT$', defaultPerUsd: 32.5, presets: [100, 300, 500, 1000] },
  VND: { code: 'VND', name: 'Vietnamese Dong', symbol: '₫', defaultPerUsd: 25400, presets: [50000, 100000, 200000, 500000], zeroDecimals: true },
  SGD: { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$', defaultPerUsd: 1.34, presets: [10, 20, 50, 100] }
};

const FX_CACHE_KEY = 'asia-2027-fx-rates-v1';

interface CachedRates {
  rates: Record<CurrencyCode, number>;
  updatedAt: string | null;
}

function defaultCurrencyForCity(city: City): CurrencyCode {
  const slug = city.slug.toLowerCase();
  const country = city.country.toLowerCase();
  if (slug === 'macau' || country.includes('macau')) return 'MOP';
  if (slug === 'hong-kong' || country.includes('hong kong')) return 'HKD';
  if (slug === 'bangkok' || country.includes('thailand')) return 'THB';
  if (country.includes('philippines') || slug.includes('manila') || slug.includes('cebu')) return 'PHP';
  if (country.includes('japan') || slug.includes('tokyo') || slug.includes('osaka') || slug.includes('kyoto')) return 'JPY';
  if (country.includes('taiwan') || slug.includes('taipei')) return 'TWD';
  if (country.includes('vietnam') || slug.includes('hanoi') || slug.includes('ho-chi-minh') || slug.includes('da-nang')) return 'VND';
  if (country.includes('singapore') || slug.includes('singapore')) return 'SGD';
  return 'LAK';
}

function loadCachedRates(): CachedRates {
  const defaults = ALL_CURRENCIES.reduce((acc, code) => {
    acc[code] = CURRENCIES[code].defaultPerUsd;
    return acc;
  }, {} as Record<CurrencyCode, number>);
  try {
    const raw = localStorage.getItem(FX_CACHE_KEY);
    if (!raw) return { rates: defaults, updatedAt: null };
    const parsed = JSON.parse(raw) as Partial<CachedRates>;
    return {
      rates: { ...defaults, ...(parsed.rates ?? {}) },
      updatedAt: parsed.updatedAt ?? null
    };
  } catch {
    return { rates: defaults, updatedAt: null };
  }
}

interface CurrencyConverterProps {
  city: City;
  embedded?: boolean;
}

export function CurrencyConverter({ city, embedded = false }: CurrencyConverterProps) {
  const [currency, setCurrency] = useState<CurrencyCode>(() => defaultCurrencyForCity(city));
  const [direction, setDirection] = useState<'local-to-usd' | 'usd-to-local'>('local-to-usd');
  const [amountText, setAmountText] = useState<string>(() =>
    String(CURRENCIES[defaultCurrencyForCity(city)].presets[1])
  );
  const [cached, setCached] = useState<CachedRates>(() => loadCachedRates());
  const [refreshing, setRefreshing] = useState(false);
  const [rateNotice, setRateNotice] = useState<string | null>(null);
  const directionRef = useRef(direction);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    directionRef.current = direction;
  }, [direction]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  // Auto-switch currency only when changing cities (not when toggling swap direction)
  useEffect(() => {
    const next = defaultCurrencyForCity(city);
    setCurrency(next);
    if (directionRef.current === 'local-to-usd') {
      setAmountText(String(CURRENCIES[next].presets[1]));
    }
  }, [city.slug, city.country]);

  async function refreshRates(manual = false) {
    if (!navigator.onLine) {
      if (manual) setRateNotice('Offline — using saved rates.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRefreshing(true);
    if (manual) setRateNotice(null);
    try {
      const res = await fetch('https://open.er-api.com/v6/latest/USD', { signal: controller.signal });
      if (res.ok) {
        const json = (await res.json()) as { rates?: Record<string, number> };
        const r = json.rates;
        if (r) {
          const safeRate = (val: number | undefined, fallback: number) =>
            typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : fallback;
          const nextRates = ALL_CURRENCIES.reduce((acc, code) => {
            acc[code] = safeRate(r[code], cached.rates[code]);
            return acc;
          }, {} as Record<CurrencyCode, number>);
          const next: CachedRates = {
            rates: nextRates,
            updatedAt: new Date().toISOString()
          };
          setCached(next);
          try {
            localStorage.setItem(FX_CACHE_KEY, JSON.stringify(next));
          } catch {
            // ignore quota errors
          }
          if (manual) setRateNotice('Rates updated.');
        }
      } else if (manual) {
        setRateNotice('Could not refresh rates right now.');
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError' && manual) {
        setRateNotice('Could not reach rate server — using saved rates.');
      }
    } finally {
      if (abortRef.current === controller) {
        setRefreshing(false);
      }
    }
  }

  // Silently refresh rates on mount if online and never updated (or older than 24h)
  useEffect(() => {
    const stale =
      !cached.updatedAt || Date.now() - new Date(cached.updatedAt).getTime() > 1000 * 60 * 60 * 24;
    if (stale && navigator.onLine) {
      refreshRates();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const meta = CURRENCIES[currency];
  const rawRate = cached.rates[currency];
  const rate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : meta.defaultPerUsd;
  const numeric = Number(amountText.replace(/,/g, ''));
  const valid = !Number.isNaN(numeric) && numeric >= 0;

  const convertedDisplay = (() => {
    if (!valid || amountText.trim() === '') return '—';
    if (direction === 'local-to-usd') {
      const usd = numeric / rate;
      return `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
    }
    const local = numeric * rate;
    const digits = meta.zeroDecimals ? 0 : 2;
    return `${meta.symbol}${local.toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    })} ${currency}`;
  })();

  function formatPreset(val: number): string {
    if (val >= 1000) return `${val / 1000}k`;
    return String(val);
  }

  function selectCurrency(code: CurrencyCode) {
    setCurrency(code);
    if (direction === 'local-to-usd') {
      setAmountText(String(CURRENCIES[code].presets[1]));
    }
  }

  return (
    <section className={embedded ? 'space-y-3' : 'space-y-2'}>
      {embedded ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-500">
            {meta.name} ({meta.code})
          </span>
          <button
            type="button"
            onClick={() => void refreshRates(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-teal-700"
            title="Refresh exchange rates when online"
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
            {rateNotice ?? (cached.updatedAt ? 'Rates cached' : 'Est. rates')}
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Coins className="w-4 h-4 text-teal-700" />
            Offline Currency Converter
          </h2>
          <button
            type="button"
            onClick={() => void refreshRates(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-teal-700"
            title="Refresh exchange rates when online"
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
            {rateNotice ?? (cached.updatedAt ? 'Rates cached' : 'Est. rates')}
          </button>
        </div>
      )}

      <div className={embedded ? 'space-y-3' : 'bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs'}>
        {/* Currency selector pills + side-trip currency picker */}
        <div className="flex items-center gap-1.5">
          <div className="grid grid-cols-4 gap-1.5 flex-1">
            {CORE_CURRENCIES.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => selectCurrency(code)}
                className={`py-1.5 rounded-xl text-xs font-semibold border transition ${
                  currency === code
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {code}
              </button>
            ))}
          </div>
          <select
            aria-label="More side-trip currencies"
            value={EXTRA_CURRENCIES.includes(currency) ? currency : ''}
            onChange={(e) => {
              if (e.target.value) selectCurrency(e.target.value as CurrencyCode);
            }}
            className={`py-1.5 px-2 rounded-xl text-xs font-semibold border transition shrink-0 ${
              EXTRA_CURRENCIES.includes(currency)
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-slate-50 text-slate-600 border-slate-200'
            }`}
          >
            <option value="" className="text-slate-700 bg-white">
              More…
            </option>
            {EXTRA_CURRENCIES.map((code) => (
              <option key={code} value={code} className="text-slate-800 bg-white">
                {code}
              </option>
            ))}
          </select>
        </div>

        {/* Amount input & Swap button */}
        <div className="flex items-center gap-2">
          <div className="flex items-center flex-1 min-w-0 rounded-xl border border-slate-300 bg-white focus-within:ring-2 focus-within:ring-teal-600 focus-within:border-teal-600 overflow-hidden">
            <span className="px-3 py-2.5 text-xs font-bold text-slate-500 bg-slate-50 border-r border-slate-200 select-none shrink-0">
              {direction === 'local-to-usd' ? meta.symbol : '$'}
            </span>
            <input
              type="number"
              inputMode="decimal"
              aria-label={direction === 'local-to-usd' ? `Amount in ${meta.name}` : 'Amount in USD'}
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              placeholder="0"
              className="w-full min-w-0 px-3 py-2.5 text-base font-bold bg-transparent focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setDirection((d) => (d === 'local-to-usd' ? 'usd-to-local' : 'local-to-usd'));
              setAmountText(direction === 'local-to-usd' ? '20' : String(meta.presets[1]));
            }}
            aria-label="Swap currency direction"
            className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 shrink-0"
          >
            <ArrowLeftRight className="w-4 h-4" />
          </button>
        </div>

        {/* Converted output */}
        <div className="rounded-xl bg-teal-50/70 border border-teal-100 px-3.5 py-2.5 flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-teal-900">
            {direction === 'local-to-usd' ? 'In USD' : `In ${meta.name}`}
          </span>
          <span className="text-lg font-bold text-teal-900 tabular-nums">{convertedDisplay}</span>
        </div>

        {/* Quick presets */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1.5 flex-wrap">
            {(direction === 'local-to-usd' ? meta.presets : [5, 10, 20, 50]).map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setAmountText(String(val))}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-700"
              >
                {direction === 'local-to-usd' ? `${meta.symbol}${formatPreset(val)}` : `$${val}`}
              </button>
            ))}
          </div>
          <span className="text-[10px] text-slate-400 shrink-0">
            1 USD ≈ {rate.toLocaleString('en-US', { maximumFractionDigits: meta.zeroDecimals ? 0 : 2 })} {currency}
          </span>
        </div>
      </div>
    </section>
  );
}
