import { useState, type FormEvent } from 'react';
import { Banknote, Bus, ExternalLink, FileCheck2, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import type { City, DocItem, Traveler, TravelerRole } from '../data/types';
import { AdminPasswordPanel } from './AdminPasswordPanel';

interface DocsViewProps {
  city: City;
  docs: DocItem[];
  travelers: Traveler[];
  currentTraveler: Traveler;
  useRemote: boolean;
  isOnline: boolean;
  onToggleDoc: (doc: DocItem) => Promise<void>;
  onAddShopping: (title: string) => Promise<void>;
  onDeleteShopping: (doc: DocItem) => Promise<void>;
  onChangeTravelerRole: (travelerId: number, role: TravelerRole) => Promise<string | null>;
}

export function DocsView({
  city,
  docs,
  travelers,
  currentTraveler,
  useRemote,
  isOnline,
  onToggleDoc,
  onAddShopping,
  onDeleteShopping,
  onChangeTravelerRole
}: DocsViewProps) {
  const currentTravelerId = currentTraveler.id;
  const currentTravelerName = currentTraveler.display_name;
  const [newItem, setNewItem] = useState('');
  const [adding, setAdding] = useState(false);

  const visas = docs.filter((d) => d.kind === 'visa');
  const shopping = docs.filter((d) => d.kind === 'shopping' && d.created_by === currentTravelerId);

  async function handleAddShopping(e: FormEvent) {
    e.preventDefault();
    if (!newItem.trim()) return;
    setAdding(true);
    await onAddShopping(newItem.trim());
    setNewItem('');
    setAdding(false);
  }

  return (
    <div className="space-y-5 pb-20">
      {/* Visas & Digital Cards */}
      <section className="space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
          <FileCheck2 className="w-4 h-4 text-teal-700" />
          Visas &amp; Entry Cards Checklist
        </h2>
        <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-2xs">
          {visas.map((doc) => {
            const done = doc.checked_by.includes(currentTravelerId);
            return (
              <div key={doc.id} className="p-3.5 flex items-start gap-3">
                <input
                  type="checkbox"
                  checked={done}
                  onChange={() => onToggleDoc(doc)}
                  className="mt-1 h-4 w-4 accent-teal-700 rounded cursor-pointer"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className={`text-sm font-semibold ${done ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                    {doc.title}
                  </div>
                  {doc.due_date && (
                    <div className="text-xs font-medium text-amber-700">Target date: {doc.due_date}</div>
                  )}
                  {doc.notes && <p className="text-xs text-slate-500 leading-relaxed">{doc.notes}</p>}
                  {doc.url && (
                    <a
                      href={doc.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline pt-0.5"
                    >
                      Open Official Portal
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* City Local Cheat Sheet */}
      <section className="space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          {city.name} Transit &amp; Money Tips
        </h2>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-2xs">
          <div className="flex items-start gap-2.5 text-xs">
            <Bus className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-800">Getting Around</div>
              <p className="text-slate-600 mt-0.5">{city.transit_tips || 'Local taxis & transit'}</p>
            </div>
          </div>
          <div className="flex items-start gap-2.5 text-xs pt-2 border-t border-slate-100">
            <Banknote className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-800">Currency Exchange</div>
              <p className="text-slate-600 mt-0.5">{city.exchange_tips || 'Local banks or exchange booths'}</p>
            </div>
          </div>
        </div>
      </section>

      {/* Personal Shopping List */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <ShoppingBag className="w-4 h-4 text-teal-700" />
            What to Buy ({currentTravelerName})
          </h2>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-medium">
            Private to you
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-2xs">
          {shopping.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 text-center">
              Your personal shopping list is empty. Add souvenirs or items you want to pick up below.
            </div>
          ) : (
            shopping.map((item) => {
              const done = item.checked_by.includes(currentTravelerId);
              return (
                <div key={item.id} className="flex items-center justify-between gap-2 px-4 py-3 text-sm">
                  <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={done}
                      onChange={() => onToggleDoc(item)}
                      className="h-4 w-4 accent-teal-700 rounded shrink-0"
                    />
                    <span className={done ? 'line-through text-slate-400 truncate' : 'text-slate-800 font-medium truncate'}>
                      {item.title}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => onDeleteShopping(item)}
                    aria-label={`Remove ${item.title}`}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
          <form onSubmit={handleAddShopping} className="p-3 flex gap-2 bg-slate-50">
            <input
              type="text"
              value={newItem}
              onChange={(e) => setNewItem(e.target.value)}
              placeholder="Add item to your personal list…"
              className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white"
            />
            <button
              type="submit"
              disabled={adding || !newItem.trim()}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </form>
        </div>
      </section>

      {/* Admin-Only Roles & Password Manager */}
      {currentTraveler.role === 'admin' && (
        <AdminPasswordPanel
          travelers={travelers}
          currentTravelerId={currentTraveler.id}
          useRemote={useRemote}
          isOnline={isOnline}
          onChangeRole={onChangeTravelerRole}
        />
      )}
    </div>
  );
}
