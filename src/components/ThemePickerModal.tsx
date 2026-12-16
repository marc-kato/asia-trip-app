import { Check, Moon, Palette, Sun, X } from 'lucide-react';
import { THEME_OPTIONS, type ThemeId } from '../lib/theme';
import { ModalShell } from './ModalShell';

interface ThemePickerModalProps {
  currentTheme: ThemeId;
  onSelectTheme: (themeId: ThemeId) => void;
  onClose: () => void;
}

export function ThemePickerModal({ currentTheme, onSelectTheme, onClose }: ThemePickerModalProps) {
  return (
    <ModalShell onClose={onClose} ariaLabel="Choose App Theme" maxWidthClass="sm:max-w-sm">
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
    </ModalShell>
  );
}
