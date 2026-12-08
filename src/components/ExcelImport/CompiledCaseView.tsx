import React, { useState } from 'react';
import type {
  CompiledCase,
  TargetKind,
  SemanticRole,
  Region,
} from '../../engine/dsl/types';
import {
  Sparkles,
  AlertTriangle,
  CheckCircle,
  Edit2,
  Save,
  X,
  Plus,
  Trash2,
  Compass,
  Eye,
  Sliders,
  Layers,
} from 'lucide-react';

interface CompiledCaseViewProps {
  compiledCase?: CompiledCase;
  caseId: string;
  caseTitle: string;
  stepText: string;
  expectedText: string;
  onUpdateCompiledCase?: (updated: CompiledCase) => void;
  onCompileSingle?: () => Promise<void>;
  isCompiling?: boolean;
}

export const CompiledCaseView: React.FC<CompiledCaseViewProps> = ({
  compiledCase,
  caseId,
  caseTitle,
  stepText,
  expectedText,
  onUpdateCompiledCase,
  onCompileSingle,
  isCompiling = false,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState<CompiledCase | null>(null);

  const startEditing = () => {
    if (compiledCase) {
      setEditDraft(JSON.parse(JSON.stringify(compiledCase)));
    } else {
      setEditDraft({
        id: caseId,
        title: caseTitle,
        source: { stepText, expectedText },
        precondition: [],
        steps: [
          {
            op: 'TAP',
            target: {
              kind: 'BUTTON',
              role: 'NONE',
              label: stepText.slice(0, 30),
              region: 'ANY',
            },
            explore: { mode: 'NONE' },
          },
        ],
        expect: [{ type: 'TEXT_VISIBLE', text: expectedText.slice(0, 30) }],
        confidence: 0.9,
        notes: 'Manuel oluşturuldu',
        compiledWith: { model: 'manual', promptVersion: '1.1' },
      });
    }
    setIsEditing(true);
  };

  const handleSaveEdit = () => {
    if (editDraft && onUpdateCompiledCase) {
      onUpdateCompiledCase(editDraft);
    }
    setIsEditing(false);
  };

  if (!compiledCase && !isEditing) {
    return (
      <div className="mt-2.5 p-3 rounded-lg bg-[#0b0c10]/80 border border-dashed border-[#303c4a] flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-[#8a95a5]">
          <Sparkles size={14} className="text-[#66fcf1]" />
          <span>Henüz DSL derlemesi yapılmadı.</span>
        </div>
        {onCompileSingle && (
          <button
            type="button"
            disabled={isCompiling}
            onClick={onCompileSingle}
            className="px-2.5 py-1 rounded bg-[#1f2833] hover:bg-[#303c4a] text-[#66fcf1] border border-[#66fcf1]/40 text-xs font-medium flex items-center gap-1.5 transition-all disabled:opacity-50"
          >
            <Sparkles size={12} />
            <span>{isCompiling ? 'Derleniyor...' : 'AI ile Derle'}</span>
          </button>
        )}
      </div>
    );
  }

  // --- EDITING FORM ---
  if (isEditing && editDraft) {
    return (
      <div className="mt-2.5 p-3.5 rounded-lg bg-[#0b0c10] border border-[#66fcf1]/50 text-xs space-y-3 font-sans">
        <div className="flex items-center justify-between border-b border-[#303c4a] pb-2">
          <div className="flex items-center gap-2">
            <Sliders size={14} className="text-[#66fcf1]" />
            <span className="font-bold text-white text-xs">DSL Planını Düzenle: {editDraft.id}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveEdit}
              className="px-2.5 py-1 rounded bg-[#66fcf1] text-[#0b0c10] font-bold text-xs flex items-center gap-1 hover:bg-[#45a29e]"
            >
              <Save size={12} />
              <span>Kaydet</span>
            </button>
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              className="p-1 text-[#8a95a5] hover:text-white"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Precondition Editor */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-mono font-bold text-gray-300">Önkoşullar (Preconditions):</label>
            <button
              type="button"
              onClick={() => {
                setEditDraft({
                  ...editDraft,
                  precondition: [
                    ...editDraft.precondition,
                    { type: 'SCREEN_TITLE', text: '' },
                  ],
                });
              }}
              className="text-[10px] text-[#66fcf1] flex items-center gap-1 hover:underline"
            >
              <Plus size={10} />
              <span>Önkoşul Ekle</span>
            </button>
          </div>
          {editDraft.precondition.map((pre, idx) => (
            <div key={idx} className="flex items-center gap-2 bg-[#1f2833] p-1.5 rounded border border-[#303c4a]">
              <select
                value={pre.type}
                onChange={(e) => {
                  const updated = [...editDraft.precondition];
                  const newType = e.target.value as any;
                  if (newType === 'SCREEN_TITLE' || newType === 'TEXT_VISIBLE' || newType === 'TEXT_GONE') {
                    updated[idx] = { type: newType, text: (pre as any).text || '' };
                  } else if (newType === 'APP_IN_FOREGROUND') {
                    updated[idx] = { type: 'APP_IN_FOREGROUND' };
                  } else if (newType === 'DIALOG_VISIBLE') {
                    updated[idx] = { type: 'DIALOG_VISIBLE', titleContains: '' };
                  }
                  setEditDraft({ ...editDraft, precondition: updated });
                }}
                className="bg-[#0b0c10] border border-[#303c4a] text-[#66fcf1] text-[11px] rounded px-1.5 py-0.5"
              >
                <option value="SCREEN_TITLE">SCREEN_TITLE</option>
                <option value="TEXT_VISIBLE">TEXT_VISIBLE</option>
                <option value="DIALOG_VISIBLE">DIALOG_VISIBLE</option>
                <option value="APP_IN_FOREGROUND">APP_IN_FOREGROUND</option>
              </select>
              {'text' in pre && (
                <input
                  type="text"
                  value={pre.text}
                  onChange={(e) => {
                    const updated = [...editDraft.precondition];
                    (updated[idx] as any).text = e.target.value;
                    setEditDraft({ ...editDraft, precondition: updated });
                  }}
                  placeholder="Ekran başlığı veya beklenen metin"
                  className="flex-1 bg-[#0b0c10] border border-[#303c4a] text-white text-[11px] rounded px-2 py-0.5 font-mono"
                />
              )}
              {'titleContains' in pre && (
                <input
                  type="text"
                  value={pre.titleContains || ''}
                  onChange={(e) => {
                    const updated = [...editDraft.precondition];
                    (updated[idx] as any).titleContains = e.target.value;
                    setEditDraft({ ...editDraft, precondition: updated });
                  }}
                  placeholder="Diyalog başlığı"
                  className="flex-1 bg-[#0b0c10] border border-[#303c4a] text-white text-[11px] rounded px-2 py-0.5 font-mono"
                />
              )}
              <button
                type="button"
                onClick={() => {
                  setEditDraft({
                    ...editDraft,
                    precondition: editDraft.precondition.filter((_, i) => i !== idx),
                  });
                }}
                className="text-red-400 hover:text-red-300 p-0.5"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>

        {/* Steps Editor */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-mono font-bold text-gray-300">Adımlar (Steps):</label>
            <button
              type="button"
              onClick={() => {
                setEditDraft({
                  ...editDraft,
                  steps: [
                    ...editDraft.steps,
                    {
                      op: 'TAP',
                      target: { kind: 'BUTTON', role: 'NONE', label: '', region: 'ANY' },
                      explore: { mode: 'NONE' },
                    },
                  ],
                });
              }}
              className="text-[10px] text-[#66fcf1] flex items-center gap-1 hover:underline"
            >
              <Plus size={10} />
              <span>Adım Ekle</span>
            </button>
          </div>

          {editDraft.steps.map((step, sIdx) => (
            <div key={sIdx} className="bg-[#1f2833] p-2 rounded-lg border border-[#303c4a] space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] bg-[#0b0c10] px-1.5 py-0.5 rounded text-[#66fcf1]">
                    #{sIdx + 1} {step.op}
                  </span>
                  <select
                    value={step.op}
                    onChange={(e) => {
                      const newOp = e.target.value as any;
                      const updated = [...editDraft.steps];
                      if (newOp === 'TAP') {
                        updated[sIdx] = {
                          op: 'TAP',
                          target: { kind: 'BUTTON', role: 'NONE', label: '', region: 'ANY' },
                          explore: { mode: 'NONE' },
                        };
                      } else if (newOp === 'TYPE') {
                        updated[sIdx] = {
                          op: 'TYPE',
                          target: { kind: 'INPUT', role: 'NONE', label: '', region: 'ANY' },
                          value: '',
                          explore: { mode: 'NONE' },
                        };
                      } else if (newOp === 'SWIPE') {
                        updated[sIdx] = { op: 'SWIPE', direction: 'LEFT' };
                      } else if (newOp === 'BACK') {
                        updated[sIdx] = { op: 'BACK' };
                      } else if (newOp === 'LAUNCH_APP') {
                        updated[sIdx] = { op: 'LAUNCH_APP', fresh: false };
                      }
                      setEditDraft({ ...editDraft, steps: updated });
                    }}
                    className="bg-[#0b0c10] border border-[#303c4a] text-white text-[11px] rounded px-1.5 py-0.5"
                  >
                    <option value="TAP">TAP</option>
                    <option value="TYPE">TYPE</option>
                    <option value="SWIPE">SWIPE</option>
                    <option value="BACK">BACK</option>
                    <option value="LAUNCH_APP">LAUNCH_APP</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setEditDraft({
                      ...editDraft,
                      steps: editDraft.steps.filter((_, i) => i !== sIdx),
                    });
                  }}
                  className="text-red-400 hover:text-red-300 p-0.5"
                >
                  <Trash2 size={12} />
                </button>
              </div>

              {/* Target & Explore Details for TAP / TYPE */}
              {(step.op === 'TAP' || step.op === 'TYPE') && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-[#0b0c10] p-2 rounded border border-[#303c4a]/60">
                  <div>
                    <label className="text-[10px] text-[#8a95a5] block">Target Kind</label>
                    <select
                      value={step.target.kind}
                      onChange={(e) => {
                        const updated = [...editDraft.steps];
                        (updated[sIdx] as any).target.kind = e.target.value as TargetKind;
                        setEditDraft({ ...editDraft, steps: updated });
                      }}
                      className="w-full bg-[#1f2833] border border-[#303c4a] text-amber-300 text-[10px] rounded px-1 py-0.5 font-mono"
                    >
                      <option value="TEXT">TEXT</option>
                      <option value="BUTTON">BUTTON</option>
                      <option value="ICON">ICON</option>
                      <option value="INPUT">INPUT</option>
                      <option value="CARD">CARD</option>
                      <option value="LIST_ITEM">LIST_ITEM</option>
                      <option value="TAB">TAB</option>
                      <option value="DIALOG_ACTION">DIALOG_ACTION</option>
                      <option value="TOGGLE">TOGGLE</option>
                      <option value="NAVIGATION">NAVIGATION</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] text-[#8a95a5] block">Role</label>
                    <select
                      value={step.target.role || 'NONE'}
                      onChange={(e) => {
                        const updated = [...editDraft.steps];
                        (updated[sIdx] as any).target.role = e.target.value as SemanticRole;
                        setEditDraft({ ...editDraft, steps: updated });
                      }}
                      className="w-full bg-[#1f2833] border border-[#303c4a] text-emerald-300 text-[10px] rounded px-1 py-0.5 font-mono"
                    >
                      <option value="NONE">NONE</option>
                      <option value="CLOSE">CLOSE</option>
                      <option value="BACK">BACK</option>
                      <option value="SEARCH">SEARCH</option>
                      <option value="SUBMIT">SUBMIT</option>
                      <option value="CANCEL">CANCEL</option>
                      <option value="CONFIRM">CONFIRM</option>
                      <option value="MENU">MENU</option>
                      <option value="SHARE">SHARE</option>
                      <option value="MORE">MORE</option>
                      <option value="ADD">ADD</option>
                      <option value="DELETE">DELETE</option>
                      <option value="EDIT">EDIT</option>
                      <option value="SETTINGS">SETTINGS</option>
                      <option value="NEXT">NEXT</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] text-[#8a95a5] block">Region</label>
                    <select
                      value={step.target.region || 'ANY'}
                      onChange={(e) => {
                        const updated = [...editDraft.steps];
                        (updated[sIdx] as any).target.region = e.target.value as Region;
                        setEditDraft({ ...editDraft, steps: updated });
                      }}
                      className="w-full bg-[#1f2833] border border-[#303c4a] text-purple-300 text-[10px] rounded px-1 py-0.5 font-mono"
                    >
                      <option value="ANY">ANY</option>
                      <option value="TOP_LEFT">TOP_LEFT</option>
                      <option value="TOP">TOP</option>
                      <option value="TOP_RIGHT">TOP_RIGHT</option>
                      <option value="CENTER">CENTER</option>
                      <option value="BOTTOM_LEFT">BOTTOM_LEFT</option>
                      <option value="BOTTOM">BOTTOM</option>
                      <option value="BOTTOM_RIGHT">BOTTOM_RIGHT</option>
                    </select>
                  </div>

                  <div className="col-span-1">
                    <label className="text-[10px] text-[#8a95a5] block">Target Label / Text</label>
                    <input
                      type="text"
                      value={step.target.label || ''}
                      onChange={(e) => {
                        const updated = [...editDraft.steps];
                        (updated[sIdx] as any).target.label = e.target.value;
                        setEditDraft({ ...editDraft, steps: updated });
                      }}
                      placeholder="Görünen metin (ikonlarda boş)"
                      className="w-full bg-[#1f2833] border border-[#303c4a] text-white text-[11px] rounded px-1.5 py-0.5 font-mono"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] text-[#8a95a5] block">Container (Bölüm)</label>
                    <input
                      type="text"
                      value={step.target.container || ''}
                      onChange={(e) => {
                        const updated = [...editDraft.steps];
                        (updated[sIdx] as any).target.container = e.target.value;
                        setEditDraft({ ...editDraft, steps: updated });
                      }}
                      placeholder="Bölüm Başlığı"
                      className="w-full bg-[#1f2833] border border-[#303c4a] text-cyan-300 text-[11px] rounded px-1.5 py-0.5 font-mono"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] text-[#8a95a5] block">Screen Context</label>
                    <input
                      type="text"
                      value={step.target.screenContext || ''}
                      onChange={(e) => {
                        const updated = [...editDraft.steps];
                        (updated[sIdx] as any).target.screenContext = e.target.value;
                        setEditDraft({ ...editDraft, steps: updated });
                      }}
                      placeholder="Örn: X ekranında"
                      className="w-full bg-[#1f2833] border border-[#303c4a] text-blue-300 text-[11px] rounded px-1.5 py-0.5 font-mono"
                    />
                  </div>

                  {step.op === 'TYPE' && (
                    <div className="col-span-3">
                      <label className="text-[10px] text-[#8a95a5] block">Yazılacak Değer (Value)</label>
                      <input
                        type="text"
                        value={step.value || ''}
                        onChange={(e) => {
                          const updated = [...editDraft.steps];
                          (updated[sIdx] as any).value = e.target.value;
                          setEditDraft({ ...editDraft, steps: updated });
                        }}
                        className="w-full bg-[#1f2833] border border-[#303c4a] text-amber-400 text-[11px] rounded px-1.5 py-0.5 font-mono"
                      />
                    </div>
                  )}

                  {/* Explore Strategy */}
                  <div className="col-span-3 flex items-center gap-2 pt-1 border-t border-[#303c4a]/50">
                    <span className="text-[10px] text-[#8a95a5] font-mono">Explore:</span>
                    <select
                      value={step.explore?.mode || 'NONE'}
                      onChange={(e) => {
                        const updated = [...editDraft.steps];
                        const mode = e.target.value as any;
                        if (mode === 'NONE') {
                          (updated[sIdx] as any).explore = { mode: 'NONE' };
                        } else if (mode === 'SCROLL_CONTAINER') {
                          (updated[sIdx] as any).explore = {
                            mode: 'SCROLL_CONTAINER',
                            direction: 'HORIZONTAL',
                            maxSwipes: 6,
                          };
                        } else if (mode === 'SCROLL_SCREEN') {
                          (updated[sIdx] as any).explore = {
                            mode: 'SCROLL_SCREEN',
                            direction: 'DOWN',
                            maxSwipes: 5,
                          };
                        }
                        setEditDraft({ ...editDraft, steps: updated });
                      }}
                      className="bg-[#1f2833] border border-[#303c4a] text-[#66fcf1] text-[10px] rounded px-1.5 py-0.5 font-mono"
                    >
                      <option value="NONE">NONE</option>
                      <option value="SCROLL_CONTAINER">SCROLL_CONTAINER</option>
                      <option value="SCROLL_SCREEN">SCROLL_SCREEN</option>
                    </select>

                    {step.explore?.mode === 'SCROLL_CONTAINER' && (
                      <>
                        <select
                          value={step.explore.direction}
                          onChange={(e) => {
                            const updated = [...editDraft.steps];
                            (updated[sIdx] as any).explore.direction = e.target.value;
                            setEditDraft({ ...editDraft, steps: updated });
                          }}
                          className="bg-[#1f2833] border border-[#303c4a] text-white text-[10px] rounded px-1.5 py-0.5 font-mono"
                        >
                          <option value="HORIZONTAL">HORIZONTAL</option>
                          <option value="VERTICAL">VERTICAL</option>
                          <option value="AUTO">AUTO</option>
                        </select>
                        <span className="text-[10px] text-[#8a95a5]">Max:</span>
                        <input
                          type="number"
                          value={step.explore.maxSwipes || 6}
                          onChange={(e) => {
                            const updated = [...editDraft.steps];
                            (updated[sIdx] as any).explore.maxSwipes = parseInt(e.target.value) || 6;
                            setEditDraft({ ...editDraft, steps: updated });
                          }}
                          className="w-12 bg-[#1f2833] border border-[#303c4a] text-white text-[10px] rounded px-1 py-0.5 font-mono text-center"
                        />
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Expect Editor */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-mono font-bold text-gray-300">Beklenen Sonuçlar (Expect):</label>
            <button
              type="button"
              onClick={() => {
                setEditDraft({
                  ...editDraft,
                  expect: [...editDraft.expect, { type: 'TEXT_VISIBLE', text: '' }],
                });
              }}
              className="text-[10px] text-[#66fcf1] flex items-center gap-1 hover:underline"
            >
              <Plus size={10} />
              <span>Expect Ekle</span>
            </button>
          </div>

          {editDraft.expect.map((exp, expIdx) => (
            <div key={expIdx} className="flex items-center gap-2 bg-[#1f2833] p-1.5 rounded border border-[#303c4a]">
              <select
                value={exp.type}
                onChange={(e) => {
                  const updated = [...editDraft.expect];
                  const newType = e.target.value as any;
                  if (newType === 'TEXT_VISIBLE' || newType === 'TEXT_GONE' || newType === 'SCREEN_TITLE') {
                    updated[expIdx] = { type: newType, text: (exp as any).text || '' };
                  } else if (newType === 'DIALOG_VISIBLE') {
                    updated[expIdx] = { type: 'DIALOG_VISIBLE', titleContains: '' };
                  } else if (newType === 'APP_IN_FOREGROUND') {
                    updated[expIdx] = { type: 'APP_IN_FOREGROUND' };
                  }
                  setEditDraft({ ...editDraft, expect: updated });
                }}
                className="bg-[#0b0c10] border border-[#303c4a] text-emerald-400 text-[11px] rounded px-1.5 py-0.5"
              >
                <option value="TEXT_VISIBLE">TEXT_VISIBLE</option>
                <option value="SCREEN_TITLE">SCREEN_TITLE</option>
                <option value="DIALOG_VISIBLE">DIALOG_VISIBLE</option>
                <option value="TEXT_GONE">TEXT_GONE</option>
                <option value="APP_IN_FOREGROUND">APP_IN_FOREGROUND</option>
              </select>

              {'text' in exp && (
                <input
                  type="text"
                  value={exp.text}
                  onChange={(e) => {
                    const updated = [...editDraft.expect];
                    (updated[expIdx] as any).text = e.target.value;
                    setEditDraft({ ...editDraft, expect: updated });
                  }}
                  placeholder="Doğrulanacak metin"
                  className="flex-1 bg-[#0b0c10] border border-[#303c4a] text-white text-[11px] rounded px-2 py-0.5 font-mono"
                />
              )}

              {'titleContains' in exp && (
                <input
                  type="text"
                  value={exp.titleContains || ''}
                  onChange={(e) => {
                    const updated = [...editDraft.expect];
                    (updated[expIdx] as any).titleContains = e.target.value;
                    setEditDraft({ ...editDraft, expect: updated });
                  }}
                  placeholder="Diyalog başlığı"
                  className="flex-1 bg-[#0b0c10] border border-[#303c4a] text-white text-[11px] rounded px-2 py-0.5 font-mono"
                />
              )}

              <button
                type="button"
                onClick={() => {
                  setEditDraft({
                    ...editDraft,
                    expect: editDraft.expect.filter((_, i) => i !== expIdx),
                  });
                }}
                className="text-red-400 hover:text-red-300 p-0.5"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // --- READ-ONLY BADGE & PILL VIEW ---
  if (!compiledCase) return null;
  const isLowConfidence = (compiledCase.confidence || 1.0) < 0.7;

  return (
    <div
      className={`mt-2.5 p-3 rounded-lg border text-xs space-y-2.5 transition-all ${
        isLowConfidence
          ? 'bg-amber-950/20 border-amber-500/50'
          : 'bg-[#0b0c10]/90 border-[#303c4a]'
      }`}
    >
      {/* Header: Title, Confidence Pill & Edit Button */}
      <div className="flex items-center justify-between gap-2 border-b border-[#303c4a]/50 pb-1.5">
        <div className="flex items-center gap-2">
          <Sparkles size={13} className="text-[#66fcf1]" />
          <span className="font-bold text-white text-[11px]">Derlenmiş DSL Planı</span>
          {isLowConfidence ? (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500 text-amber-300 text-[10px] font-semibold animate-pulse">
              <AlertTriangle size={11} />
              <span>AI emin değil ({Math.round((compiledCase.confidence || 0) * 100)}%), lütfen kontrol edin</span>
            </span>
          ) : (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[10px] font-mono">
              <CheckCircle size={11} />
              <span>Güven: {Math.round((compiledCase.confidence || 1) * 100)}%</span>
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={startEditing}
          className="px-2 py-0.5 rounded bg-[#1f2833] hover:bg-[#303c4a] text-[#66fcf1] border border-[#303c4a] hover:border-[#66fcf1] text-[11px] font-medium flex items-center gap-1 transition-all"
        >
          <Edit2 size={11} />
          <span>Düzenle</span>
        </button>
      </div>

      {/* Preconditions */}
      {compiledCase.precondition && compiledCase.precondition.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[#8a95a5] font-mono font-medium flex items-center gap-1">
            <Layers size={11} className="text-blue-400" />
            <span>Önkoşul:</span>
          </span>
          {compiledCase.precondition.map((pre, pIdx) => (
            <span
              key={pIdx}
              className="px-2 py-0.5 rounded bg-blue-950/40 border border-blue-500/40 text-blue-300 font-mono text-[10px]"
            >
              {pre.type === 'SCREEN_TITLE' && `Ekran Başlığı: "${pre.text}"`}
              {pre.type === 'TEXT_VISIBLE' && `Görünür Metin: "${pre.text}"`}
              {pre.type === 'DIALOG_VISIBLE' && `Diyalog: "${pre.titleContains || 'Herhangi'}"`}
              {pre.type === 'APP_IN_FOREGROUND' && 'Uygulama Açık'}
            </span>
          ))}
        </div>
      )}

      {/* Steps List */}
      <div className="space-y-1.5">
        <span className="text-[10px] font-mono uppercase tracking-wider text-[#8a95a5] block">
          Eylem Adımları ({compiledCase.steps.length}):
        </span>

        {compiledCase.steps.map((step, sIdx) => (
          <div
            key={sIdx}
            className="flex flex-wrap items-center gap-1.5 p-1.5 rounded bg-[#1f2833]/60 border border-[#303c4a]/50 text-[11px]"
          >
            {/* Op Badge */}
            <span className="px-1.5 py-0.5 rounded bg-[#66fcf1]/20 border border-[#66fcf1]/40 text-[#66fcf1] font-bold font-mono text-[10px]">
              {step.op}
            </span>

            {/* Target Details */}
            {(step.op === 'TAP' || step.op === 'TYPE') && (
              <>
                <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 font-mono text-[10px]">
                  {step.target.kind}
                </span>

                {step.target.role && step.target.role !== 'NONE' && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-mono text-[10px]">
                    Role: {step.target.role}
                  </span>
                )}

                {step.target.label && (
                  <span className="px-2 py-0.5 rounded bg-[#0b0c10] border border-[#303c4a] text-white font-medium text-[11px]">
                    "{step.target.label}"
                  </span>
                )}

                {step.target.container && (
                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 font-mono text-[10px]">
                    Bölüm: [{step.target.container}]
                  </span>
                )}

                {step.target.screenContext && (
                  <span className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/30 text-blue-300 font-mono text-[10px]">
                    Ekran: [{step.target.screenContext}]
                  </span>
                )}

                {step.target.region && step.target.region !== 'ANY' && (
                  <span className="px-1.5 py-0.5 rounded bg-purple-500/10 border border-purple-500/30 text-purple-300 font-mono text-[10px]">
                    {step.target.region}
                  </span>
                )}

                {step.op === 'TYPE' && (
                  <span className="px-2 py-0.5 rounded bg-amber-950/40 border border-amber-500/50 text-amber-200 font-mono text-[10px]">
                    Değer: "{step.value}"
                  </span>
                )}

                {/* Explore Pill */}
                {step.explore && step.explore.mode !== 'NONE' && (
                  <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-pink-500/10 border border-pink-500/30 text-pink-300 font-mono text-[10px]">
                    <Compass size={10} />
                    <span>
                      {step.explore.mode} ({step.explore.direction}, max:{step.explore.maxSwipes})
                    </span>
                  </span>
                )}
              </>
            )}

            {step.op === 'SWIPE' && (
              <span className="px-1.5 py-0.5 rounded bg-purple-500/10 border border-purple-500/30 text-purple-300 font-mono text-[10px]">
                Yön: {step.direction} {step.container ? `[${step.container}]` : ''}
              </span>
            )}
          </div>
        ))}
      </div>

      {/* Expect List */}
      <div className="space-y-1">
        <span className="text-[10px] font-mono uppercase tracking-wider text-[#8a95a5] block">
          Beklenen Doğrulama (Expect):
        </span>
        <div className="flex flex-wrap gap-1.5">
          {compiledCase.expect.map((exp, eIdx) => (
            <span
              key={eIdx}
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-950/40 border border-emerald-500/40 text-emerald-300 font-mono text-[10px]"
            >
              <Eye size={10} />
              {exp.type === 'TEXT_VISIBLE' && `Metin: "${exp.text}"`}
              {exp.type === 'SCREEN_TITLE' && `Ekran Başlığı: "${exp.text}"`}
              {exp.type === 'DIALOG_VISIBLE' && `Diyalog: "${exp.titleContains || 'Açık'}"`}
              {exp.type === 'TEXT_GONE' && `Kayboldu: "${exp.text}"`}
              {exp.type === 'APP_IN_FOREGROUND' && 'Uygulama Açık'}
              {exp.type === 'VISUAL_CHECK' && `Görsel Kontrol: ${exp.question}`}
            </span>
          ))}
        </div>
      </div>

      {/* Notes / Reason if any */}
      {compiledCase.notes && (
        <div className="text-[10px] font-mono text-[#8a95a5] bg-[#0b0c10] p-1.5 rounded border border-[#303c4a]/50">
          <span className="text-gray-400 font-semibold">Notlar:</span> {compiledCase.notes}
        </div>
      )}
    </div>
  );
};
