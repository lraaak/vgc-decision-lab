import React, { useState, useEffect, useMemo } from 'react';
import { TeamsData } from '../types';
import { PokemonSprite } from './PokemonSprite';
import {
  X,
  Upload,
  Link2,
  ArrowLeftRight,
  CheckCircle2,
  AlertCircle,
  FolderOpen,
  Search,
  Sparkles,
  FileText
} from 'lucide-react';

interface SavedTeamEntry {
  name: string;
  relPath: string;
  isMeta: boolean;
  species: string[];
}

interface TeamUploadModalProps {
  isOpen: boolean;
  initialSide?: 'p1' | 'p2';
  onClose: () => void;
  onTeamsUpdated: (teamsData: TeamsData) => void;
}

export const TeamUploadModal: React.FC<TeamUploadModalProps> = ({
  isOpen,
  initialSide = 'p1',
  onClose,
  onTeamsUpdated
}) => {
  const [side, setSide] = useState<'p1' | 'p2'>(initialSide);
  const [mode, setMode] = useState<'paste' | 'library'>('paste');
  const [sourceText, setSourceText] = useState<string>('');
  const [saveAsName, setSaveAsName] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [teamsList, setTeamsList] = useState<SavedTeamEntry[]>([]);
  const [activeData, setActiveData] = useState<TeamsData | null>(null);
  const [rawTeams, setRawTeams] = useState<{ p1: string; p2: string }>({ p1: '', p2: '' });

  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSide(initialSide);
      setErrorMsg(null);
      setSuccessMsg(null);
      loadTeamsLibrary();
    }
  }, [isOpen, initialSide]);

  const loadTeamsLibrary = async () => {
    try {
      const res = await fetch('/api/teams');
      if (!res.ok) throw new Error('Could not load team library (make sure `npm run web:dev` is running).');
      const data = await res.json();
      setTeamsList(data.teams || []);
      if (data.teamsData) setActiveData(data.teamsData);
      setRawTeams({ p1: data.p1Raw || '', p2: data.p2Raw || '' });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load teams.');
    }
  };

  const handleImport = async (sourceOverride?: string) => {
    const src = (sourceOverride ?? sourceText).trim();
    if (!src) {
      setErrorMsg('Paste a Pokepaste URL (https://pokepast.es/...), raw Showdown text, or upload a .txt file.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await fetch('/api/teams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          side,
          source: src,
          saveAsName: saveAsName.trim() || undefined
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `Import failed (HTTP ${res.status})`);

      setTeamsList(data.teams || []);
      if (data.teamsData) {
        setActiveData(data.teamsData);
        onTeamsUpdated(data.teamsData);
      }
      setRawTeams({ p1: data.p1Raw || '', p2: data.p2Raw || '' });
      setSuccessMsg(data.message || 'Team loaded!');
      setSourceText('');
      setSaveAsName('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to import Pokepaste.');
    } finally {
      setBusy(false);
    }
  };

  const handleSwapSides = async () => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch('/api/teams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'swap' })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Swap failed');
      if (data.teamsData) {
        setActiveData(data.teamsData);
        onTeamsUpdated(data.teamsData);
      }
      setRawTeams({ p1: data.p1Raw || '', p2: data.p2Raw || '' });
      setSuccessMsg('Swapped Your Team (P1) ↔ Opponent Team (P2)!');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Swap failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const text = (ev.target?.result as string) || '';
      setSourceText(text);
      if (!saveAsName && file.name.endsWith('.txt')) {
        const base = file.name.replace(/\.txt$/i, '');
        if (base !== 'team1' && base !== 'team2') setSaveAsName(base);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const filteredTeams = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return teamsList;
    return teamsList.filter(
      t =>
        t.name.toLowerCase().includes(q) ||
        t.species.some(s => s.toLowerCase().includes(q))
    );
  }, [teamsList, searchQuery]);

  const customTeams = useMemo(() => filteredTeams.filter(t => !t.isMeta), [filteredTeams]);
  const metaTeams = useMemo(() => filteredTeams.filter(t => t.isMeta), [filteredTeams]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] bg-[#10131c] border border-white/10 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-400/15 border border-amber-400/30 flex items-center justify-center">
              <Upload className="w-4 h-4 text-amber-300" />
            </div>
            <div>
              <h2 className="text-sm font-black text-white">Upload or Switch Pokepastes</h2>
              <p className="text-[11px] text-slate-400">
                Paste a Pokepaste URL, raw Showdown export, upload a .txt file, or pick from your 30+ Meta Teams
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Active P1 vs P2 Preview Strip + Swap */}
        {activeData && (
          <div className="px-5 py-3 bg-[#0b0d14] border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setSide('p1')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border transition-all ${
                side === 'p1'
                  ? 'bg-cyan-500/15 border-cyan-400/50'
                  : 'bg-white/[0.02] border-white/[0.06] hover:border-white/15'
              }`}
            >
              <span className="text-[10px] font-black uppercase text-cyan-300">Your Team (P1)</span>
              <div className="flex items-center -space-x-1">
                {activeData.p1.slice(0, 6).map((m, idx) => (
                  <PokemonSprite key={idx} name={m.name} className="w-7 h-7" />
                ))}
              </div>
            </button>

            <button
              type="button"
              onClick={handleSwapSides}
              disabled={busy}
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] font-bold text-slate-300 flex items-center gap-1.5 transition-all disabled:opacity-40"
              title="Swap Your Team and Opponent Team"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-amber-300" />
              <span>Swap Sides</span>
            </button>

            <button
              type="button"
              onClick={() => setSide('p2')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border transition-all ${
                side === 'p2'
                  ? 'bg-rose-500/15 border-rose-400/50'
                  : 'bg-white/[0.02] border-white/[0.06] hover:border-white/15'
              }`}
            >
              <span className="text-[10px] font-black uppercase text-rose-300">Opponent (P2)</span>
              <div className="flex items-center -space-x-1">
                {activeData.p2.slice(0, 6).map((m, idx) => (
                  <PokemonSprite key={idx} name={m.name} className="w-7 h-7" />
                ))}
              </div>
            </button>
          </div>
        )}

        {/* Mode Switcher */}
        <div className="px-5 pt-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center bg-[#090b10] border border-white/[0.07] rounded-xl p-1 gap-1 text-xs">
            <button
              type="button"
              onClick={() => setMode('paste')}
              className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                mode === 'paste' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Paste URL / Text / Upload</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('library')}
              className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                mode === 'library' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Saved & Meta Teams ({teamsList.length})</span>
            </button>
          </div>

          <span className="text-xs text-slate-400">
            Target:{' '}
            <strong className={side === 'p1' ? 'text-cyan-300' : 'text-rose-300'}>
              {side === 'p1' ? 'Your Team (P1)' : 'Opponent Team (P2)'}
            </strong>
          </span>
        </div>

        {/* Status Messages */}
        {(errorMsg || successMsg) && (
          <div className="px-5 pt-3">
            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{errorMsg}</span>
              </div>
            )}
            {successMsg && (
              <div className="p-2.5 rounded-xl bg-emerald-950/50 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>{successMsg}</span>
              </div>
            )}
          </div>
        )}

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 flex flex-col gap-4">
          {mode === 'paste' ? (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-bold text-slate-300">
                  Pokepaste URL (`https://pokepast.es/...`) or Showdown Export Text
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSourceText(side === 'p1' ? rawTeams.p1 : rawTeams.p2)}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-[11px] font-semibold text-slate-300 flex items-center gap-1"
                  >
                    <FileText className="w-3 h-3" />
                    <span>Load Current {side.toUpperCase()}</span>
                  </button>
                  <label className="cursor-pointer px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-[11px] font-bold text-indigo-200 flex items-center gap-1">
                    <Upload className="w-3 h-3" />
                    <span>Upload .txt File</span>
                    <input type="file" accept=".txt,text/plain" className="hidden" onChange={handleFileChange} />
                  </label>
                </div>
              </div>

              <textarea
                value={sourceText}
                onChange={e => setSourceText(e.target.value)}
                rows={10}
                placeholder={`Paste a URL like:\nhttps://pokepast.es/xxxxxxxxxxxx\n\nOr paste a raw Pokémon Showdown team export:\nGholdengo @ Life Orb\nAbility: Good as Gold\nLevel: 50\nEVs: 212 HP / 132 SpA / 76 SpD / 92 Spe\nModest Nature\n- Make It Rain\n- Shadow Ball\n- Nasty Plot\n- Protect`}
                className="w-full bg-[#090b10] border border-white/[0.09] focus:border-amber-400/60 rounded-xl p-3 text-xs font-mono text-slate-200 focus:outline-none resize-y"
              />

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="flex-1 flex items-center gap-2">
                  <input
                    type="text"
                    value={saveAsName}
                    onChange={e => setSaveAsName(e.target.value)}
                    placeholder="Optional: also save to library & RL training pool as (e.g. my_worlds_team)"
                    className="w-full bg-[#090b10] border border-white/[0.08] focus:border-amber-400/60 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleImport()}
                  disabled={busy || !sourceText.trim()}
                  className={`px-5 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all disabled:opacity-40 ${
                    side === 'p1'
                      ? 'bg-cyan-400 hover:bg-cyan-300 text-slate-950'
                      : 'bg-rose-400 hover:bg-rose-300 text-slate-950'
                  }`}
                >
                  {busy ? (
                    <div className="w-3.5 h-3.5 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>Load into {side === 'p1' ? 'Your Team (P1)' : 'Opponent (P2)'}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-4">
              {/* Search bar */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Filter by team name or Pokémon (e.g. Sneasler, Incineroar, Raichu, Big6)..."
                  className="w-full bg-[#090b10] border border-white/[0.08] focus:border-amber-400/60 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-200 focus:outline-none"
                />
              </div>

              {/* Custom Saved Teams */}
              {customTeams.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    Your Saved Teams ({customTeams.length})
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {customTeams.map(t => (
                      <button
                        key={t.relPath}
                        type="button"
                        disabled={busy}
                        onClick={() => handleImport(t.relPath)}
                        className="p-2.5 rounded-xl bg-[#090b10] hover:bg-white/[0.06] border border-white/[0.07] hover:border-amber-400/40 text-left flex flex-col gap-1.5 transition-all disabled:opacity-40"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-white truncate">{t.name}</span>
                          <span className="text-[10px] text-amber-300 font-semibold shrink-0">Load →</span>
                        </div>
                        <div className="flex items-center gap-1">
                          {t.species.map((sp, i) => (
                            <PokemonSprite key={i} name={sp} className="w-7 h-7" />
                          ))}
                        </div>
                        <span className="text-[10px] text-slate-400 truncate">{t.species.join(' · ')}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Real 1684-1892 Elo Meta Teams */}
              {metaTeams.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Real High-Elo Reg M-C Meta Teams ({metaTeams.length})</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {metaTeams.map(t => (
                      <button
                        key={t.relPath}
                        type="button"
                        disabled={busy}
                        onClick={() => handleImport(t.relPath)}
                        className="p-2.5 rounded-xl bg-[#090b10] hover:bg-white/[0.06] border border-white/[0.07] hover:border-indigo-400/40 text-left flex flex-col gap-1.5 transition-all disabled:opacity-40"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-100 truncate">{t.name}</span>
                          <span className="text-[10px] text-indigo-300 font-semibold shrink-0">Load →</span>
                        </div>
                        <div className="flex items-center gap-1">
                          {t.species.map((sp, i) => (
                            <PokemonSprite key={i} name={sp} className="w-7 h-7" />
                          ))}
                        </div>
                        <span className="text-[10px] text-slate-400 truncate">{t.species.join(' · ')}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
