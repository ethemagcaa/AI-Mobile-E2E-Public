import React, { useState } from 'react';
import {
  Play,
  Terminal,
  RotateCcw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Loader2,
  Sparkles,
  Layers,
  Clock,
  Send,
} from 'lucide-react';
import { Action, ActionResult, ActionType, ActionStatus } from '../types/action';

interface ActionConsolePanelProps {
  lastActionResult: ActionResult | null;
  actionHistory: ActionResult[];
  isExecutingAction: boolean;
  onExecuteAction: (action: Action) => void;
  onParseAndExecuteTurkish: (command: string) => void;
  onClearHistory: () => void;
}

export const ActionConsolePanel: React.FC<ActionConsolePanelProps> = ({
  lastActionResult,
  actionHistory,
  isExecutingAction,
  onExecuteAction,
  onParseAndExecuteTurkish,
  onClearHistory,
}) => {
  const [selectedType, setSelectedType] = useState<ActionType>('OPEN');
  const [targetInput, setTargetInput] = useState('Play Store');
  const [textInput, setTextInput] = useState('');
  const [naturalCommand, setNaturalCommand] = useState("Play Store'u aç");
  const [activeTab, setActiveTab] = useState<'console' | 'history'>('console');

  const handleStructuredSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const action: Action = {
      type: selectedType,
      target: (selectedType === 'OPEN' || selectedType === 'TAP' || selectedType === 'INPUT_TEXT') && targetInput.trim() ? targetInput.trim() : undefined,
      text: selectedType === 'INPUT_TEXT' && textInput.trim() ? textInput.trim() : undefined,
    };
    onExecuteAction(action);
  };

  const handleNaturalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (naturalCommand.trim()) {
      onParseAndExecuteTurkish(naturalCommand.trim());
    }
  };

  const getStatusBadge = (status: ActionStatus) => {
    switch (status) {
      case 'PASS':
        return (
          <span className="flex items-center gap-1 text-[11px] font-mono font-bold text-black bg-[#4ade80] px-2 py-0.5 rounded shadow-sm">
            <CheckCircle2 size={12} /> PASS
          </span>
        );
      case 'FAIL':
        return (
          <span className="flex items-center gap-1 text-[11px] font-mono font-bold text-white bg-red-500 px-2 py-0.5 rounded shadow-sm">
            <XCircle size={12} /> FAIL
          </span>
        );
      case 'BLOCKED':
        return (
          <span className="flex items-center gap-1 text-[11px] font-mono font-bold text-black bg-yellow-400 px-2 py-0.5 rounded shadow-sm">
            <AlertTriangle size={12} /> BLOCKED
          </span>
        );
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#161a22] border-l border-[#303c4a] text-xs select-none">
      {/* 1. Header & Sub-Tabs */}
      <div className="p-3 border-b border-[#303c4a] bg-[#1f2833]/60 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-white font-bold tracking-wide">
            <Terminal size={15} className="text-[#66fcf1]" />
            <span>ACTION ENGINE</span>
          </div>
          <span className="text-[10px] font-mono px-1.5 py-0.5 bg-[#66fcf1]/10 text-[#66fcf1] border border-[#66fcf1]/30 rounded">
            V0.2.1
          </span>
        </div>

        <div className="flex p-1 bg-[#0b0c10] rounded-lg border border-[#303c4a] gap-1">
          <button
            onClick={() => setActiveTab('console')}
            className={`flex-1 py-1 rounded text-xs font-semibold transition-all ${
              activeTab === 'console'
                ? 'bg-[#1f2833] text-[#66fcf1] border border-[#66fcf1]/30 shadow-sm'
                : 'text-[#8a95a5] hover:text-white'
            }`}
          >
            Konsol
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`flex-1 py-1 rounded text-xs font-semibold transition-all flex items-center justify-center gap-1 ${
              activeTab === 'history'
                ? 'bg-[#1f2833] text-[#66fcf1] border border-[#66fcf1]/30 shadow-sm'
                : 'text-[#8a95a5] hover:text-white'
            }`}
          >
            <Clock size={12} />
            <span>Geçmiş ({actionHistory.length})</span>
          </button>
        </div>
      </div>

      {activeTab === 'console' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {/* 2. Structured Action Controls */}
          <form onSubmit={handleStructuredSubmit} className="bg-[#0b0c10] p-3 rounded-xl border border-[#303c4a] space-y-3">
            <div className="text-[11px] font-mono text-[#8a95a5] uppercase font-bold flex items-center gap-1">
              <Layers size={12} className="text-[#66fcf1]" />
              <span>Yapısal Eylem (Structured Action)</span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-1">
                <label className="text-[10px] text-[#8a95a5] block mb-1">Eylem Tipi</label>
                <select
                  value={selectedType}
                  onChange={(e) => setSelectedType(e.target.value as ActionType)}
                  className="w-full bg-[#161a22] border border-[#303c4a] text-white rounded p-1.5 text-xs font-mono focus:border-[#66fcf1] focus:outline-none"
                >
                  <option value="OPEN">OPEN</option>
                  <option value="TAP">TAP</option>
                  <option value="INPUT_TEXT">INPUT_TEXT</option>
                  <option value="SWIPE_UP">SWIPE_UP</option>
                  <option value="SWIPE_DOWN">SWIPE_DOWN</option>
                  <option value="BACK">BACK</option>
                  <option value="HOME">HOME</option>
                </select>
              </div>

              <div className="col-span-2">
                <label className="text-[10px] text-[#8a95a5] block mb-1">Hedef Öğe (Target)</label>
                <input
                  type="text"
                  value={targetInput}
                  onChange={(e) => setTargetInput(e.target.value)}
                  disabled={selectedType === 'SWIPE_UP' || selectedType === 'SWIPE_DOWN' || selectedType === 'BACK' || selectedType === 'HOME'}
                  placeholder="Örn: Play Store, Ayarlar..."
                  className="w-full bg-[#161a22] border border-[#303c4a] text-white rounded p-1.5 text-xs font-mono disabled:opacity-40 focus:border-[#66fcf1] focus:outline-none"
                />
              </div>
            </div>

            {selectedType === 'INPUT_TEXT' && (
              <div>
                <label className="text-[10px] text-[#8a95a5] block mb-1">Gönderilecek Metin (Text)</label>
                <input
                  type="text"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder="Yazılacak metin..."
                  className="w-full bg-[#161a22] border border-[#303c4a] text-white rounded p-1.5 text-xs font-mono focus:border-[#66fcf1] focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={isExecutingAction}
              className="w-full py-2 bg-[#66fcf1] hover:bg-[#45a29e] disabled:opacity-50 text-black font-bold rounded-lg text-xs font-mono flex items-center justify-center gap-1.5 transition-all shadow-md shadow-[#66fcf1]/10"
            >
              {isExecutingAction ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  <span>Yürütülüyor (OBSERVE → RESOLVE → ACT)...</span>
                </>
              ) : (
                <>
                  <Play size={13} fill="currentColor" />
                  <span>EYLEMİ ÇALIŞTIR (EXECUTE)</span>
                </>
              )}
            </button>
          </form>

          {/* 3. Simple Turkish NLP Parser Command Input */}
          <form onSubmit={handleNaturalSubmit} className="bg-[#0b0c10] p-3 rounded-xl border border-[#303c4a] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono text-[#8a95a5] uppercase font-bold flex items-center gap-1">
                <Sparkles size={12} className="text-[#fbbf24]" />
                <span>Türkçe Komut (Simple Parser)</span>
              </span>
              <span className="text-[9px] text-[#8a95a5] font-mono">Regex NLP</span>
            </div>

            <div className="flex gap-1.5">
              <input
                type="text"
                value={naturalCommand}
                onChange={(e) => setNaturalCommand(e.target.value)}
                placeholder="Örn: Play Store'u aç, Geri dön..."
                className="flex-1 bg-[#161a22] border border-[#303c4a] text-white rounded p-1.5 text-xs font-mono focus:border-[#fbbf24] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isExecutingAction}
                className="px-3 bg-[#fbbf24] hover:bg-[#f59e0b] disabled:opacity-50 text-black font-bold rounded text-xs flex items-center gap-1 font-mono transition-colors"
              >
                <Send size={11} />
                Çalıştır
              </button>
            </div>
          </form>

          {/* 4. Active / Last Action Execution Trace */}
          {lastActionResult && (
            <div className="bg-[#0b0c10] p-3 rounded-xl border border-[#303c4a] space-y-2.5 animate-fade-in">
              <div className="flex items-center justify-between pb-2 border-b border-[#303c4a]">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-white text-xs">{lastActionResult.id}</span>
                  <span className="text-[11px] font-mono text-[#66fcf1]">
                    {lastActionResult.action.type}{' '}
                    {lastActionResult.action.target ? `"${lastActionResult.action.target}"` : ''}
                  </span>
                </div>
                {getStatusBadge(lastActionResult.status)}
              </div>

              {/* Step-by-Step Trace Log */}
              <div className="space-y-1.5 font-mono text-[11px]">
                {lastActionResult.trace.map((t, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-gray-300">
                    <span
                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                        t.step.startsWith('OBSERVE')
                          ? 'bg-[#38bdf8]/20 text-[#38bdf8]'
                          : t.step.startsWith('RESOLVE')
                          ? 'bg-[#c084fc]/20 text-[#c084fc]'
                          : t.step.startsWith('ACT')
                          ? 'bg-[#fbbf24]/20 text-[#fbbf24]'
                          : t.step.startsWith('VERIFY')
                          ? 'bg-[#4ade80]/20 text-[#4ade80]'
                          : 'bg-gray-800 text-gray-400'
                      }`}
                    >
                      {t.step}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div>{t.description}</div>
                      {t.details && <div className="text-[10px] text-[#8a95a5] truncate">{t.details}</div>}
                    </div>
                  </div>
                ))}
              </div>

              {/* Execution Summary Bar */}
              <div className="pt-2 border-t border-[#303c4a] flex items-center justify-between text-[10px] font-mono text-[#8a95a5]">
                <span>
                  Süre: <strong className="text-white">{lastActionResult.durationMs}ms</strong>
                </span>
                <span>
                  Ekran: <strong className={lastActionResult.screenChanged ? 'text-[#4ade80]' : 'text-gray-400'}>{lastActionResult.screenChanged ? 'Değişti' : 'Değişmedi'}</strong>
                </span>
                {lastActionResult.packageChanged && (
                  <span className="text-[#66fcf1]">Paket Değişti</span>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* History View */
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          <div className="flex justify-between items-center mb-1">
            <span className="text-[11px] font-mono text-[#8a95a5]">Toplam {actionHistory.length} eylem kaydı</span>
            {actionHistory.length > 0 && (
              <button
                onClick={onClearHistory}
                className="text-[10px] font-mono text-red-400 hover:text-red-300 flex items-center gap-1"
              >
                <RotateCcw size={10} /> Temizle
              </button>
            )}
          </div>

          {actionHistory.length > 0 ? (
            actionHistory.map((item) => (
              <div
                key={item.id}
                className="bg-[#0b0c10] p-2.5 rounded-lg border border-[#303c4a] space-y-1 font-mono text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white text-[11px]">{item.id}</span>
                  {getStatusBadge(item.status)}
                </div>

                <div className="text-[#66fcf1] font-semibold text-[11px] truncate">
                  {item.action.type} {item.action.target ? `"${item.action.target}"` : ''}
                </div>

                <div className="text-[10px] text-[#8a95a5] flex items-center justify-between pt-1 border-t border-gray-800">
                  <span>{item.durationMs}ms</span>
                  <span className="truncate max-w-[150px]">{item.afterPackage.split('.').pop() || item.beforePackage.split('.').pop()}</span>
                </div>
              </div>
            ))
          ) : (
            <div className="text-center py-12 text-[#8a95a5]">
              <Clock size={24} className="mx-auto mb-2 opacity-40" />
              <p>Henüz eylem geçmişi bulunmuyor.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
