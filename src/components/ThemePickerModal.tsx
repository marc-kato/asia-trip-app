import { Check, Moon, Palette, Sun, X } from 'lucide-react';
import { THEME_OPTIONS, type ThemeId } from '../lib/theme';

interface ThemePickerModalProps {
  currentTheme: ThemeId;
  onSelectTheme: (themeId: ThemeId) => void;
  onClose: () => void;
}

export function ThemePickerModal({ currentTheme, onSelectTheme, onClose }: ThemePickerModalProps) {
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-xl border border-slate-200">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Palette className="w-4 h-4 text-teal-700" />
            Choose App Theme
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close theme picker"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-2">
          {THEME_OPTIONS.map((t) => {
            const active = t.id === currentTheme;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTheme(t.id)}
                className={`w-full text-left px-3.5 py-3 rounded-2xl border flex items-center justify-between gap-3 transition ${
                  active
                    ? 'border-teal-700 bg-teal-50/60 ring-1 ring-teal-700'
                    : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-9 h-9 rounded-xl border border-slate-300/70 flex items-center justify-center shrink-0 shadow-2xs"
                    style={{ backgroundColor: t.swatchBg }}
                  >
                    <span
                      className="w-4 h-4 rounded-full inline-block"
                      style={{ backgroundColor: t.swatchPrimary }}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <span>{t.name}</span>
                      {t.isDark ? (
                        <Moon className="w-3.5 h-3.5 text-teal-700" />
                      ) : (
                        <Sun className="w-3.5 h-3.5 text-amber-700 opacity-70" />
                      )}
                    </div>
                    <div className="text-xs text-slate-500 truncate">{t.subtitle}</div>
                  </div>
                </div>
                {active && (
                  <span className="w-6 h-6 rounded-full bg-teal-700 text-white flex items-center justify-center shrink-0">
                    <Check className="w-3.5 h-3.5" />
                  </span>
                )}
              </button>
            );
          })}
          <p className="text-[11px] text-slate-500 text-center pt-1">
            Saved on this phone—each traveler can pick their own theme.
          </p>
        </div>
      </div>
    </div>
  );
}
