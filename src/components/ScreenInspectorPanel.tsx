import React, { useState, useMemo, useEffect } from 'react';
import {
  Scan,
  Search,
  Eye,
  EyeOff,
  Crosshair,
  Loader2,
  MousePointerClick,
  Sparkles,
  Layers,
  Filter,
  CheckCircle2,
  ArrowRightLeft,
  MoveHorizontal,
  MoveVertical,
  ChevronRight,
  ChevronDown,
  Check,
  AlertTriangle,
  Terminal,
  Download,
  FolderOpen,
  X,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { UIElement, ScreenModel, ElementMatchResult } from '../types/inspector';
import type { ScrollContainerInfo } from '../services/agent/scrollContainerAnalyzer';
import { ContainerExplorer } from '../services/agent/containerExplorer';
import { ScreenMap } from '../services/agent/screenMap';
import { ScreenSnapshotObserver } from '../engine/resolver/screenSnapshot';
import { TargetResolver } from '../engine/resolver/resolver';
import type { Target } from '../engine/dsl/types';
import type { ResolveResult } from '../engine/resolver/types';

interface ScreenInspectorPanelProps {
  screenModel: ScreenModel | null;
  deviceId?: string;
  isInspecting: boolean;
  selectedElement: UIElement | null;
  hoveredElement: UIElement | null;
  selectedScrollContainer?: ScrollContainerInfo | null;
  showOverlay: boolean;
  searchResult: ElementMatchResult | null;
  isPerformingAction: boolean;
  onInspectScreen: () => void;
  onToggleOverlay: () => void;
  onSelectElement: (element: UIElement | null) => void;
  onSelectScrollContainer?: (container: ScrollContainerInfo | null) => void;
  onHoverElement: (element: UIElement | null) => void;
  onSearchElement: (query: string) => void;
  onTapElement: (element: UIElement) => void;
}

export const ScreenInspectorPanel: React.FC<ScreenInspectorPanelProps> = ({
  screenModel,
  deviceId,
  isInspecting,
  selectedElement,
  hoveredElement: _hoveredElement,
  selectedScrollContainer,
  showOverlay,
  searchResult,
  isPerformingAction,
  onInspectScreen,
  onToggleOverlay,
  onSelectElement,
  onSelectScrollContainer,
  onHoverElement,
  onSearchElement,
  onTapElement,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [onlyClickable, setOnlyClickable] = useState(false);
  const [expandedContainers, setExpandedContainers] = useState<Record<string, boolean>>({});

  // Target Resolver Debug State
  const [targetJsonInput, setTargetJsonInput] = useState<string>(
    JSON.stringify(
      {
        kind: 'ICON',
        role: 'CLOSE',
        synonyms: ['Kapat', 'Close', 'X', 'Çarpı'],
        region: 'TOP_RIGHT',
      },
      null,
      2
    )
  );
  const [resolveResult, setResolveResult] = useState<ResolveResult | null>(null);
  const [isResolving, setIsResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  // Fixture Saving Notification State
  const [isSavingFixture, setIsSavingFixture] = useState(false);
  const [savedFixtureNotification, setSavedFixtureNotification] = useState<{
    folderPath: string;
    xmlFile: string;
    screenshotFile?: string;
    metaFile: string;
    expectedFile: string;
  } | null>(null);
  const [saveFixtureError, setSaveFixtureError] = useState<string | null>(null);

  const handleSaveSnapshot = async () => {
    if (!screenModel) return;
    setIsSavingFixture(true);
    setSaveFixtureError(null);
    setSavedFixtureNotification(null);

    try {
      const result = await invoke<{
        folderPath: string;
        xmlFile: string;
        screenshotFile?: string;
        metaFile: string;
        expectedFile: string;
      }>('save_screen_fixture', {
        payload: {
          deviceId: deviceId || screenModel.deviceId || '',
          packageName: screenModel.packageName || '',
          rawXml: screenModel.rawXml || '',
          xmlSizeBytes: screenModel.xmlSizeBytes || screenModel.rawXml?.length || 0,
          xmlHash: screenModel.xmlHash || '',
          screenWidth: screenModel.screenWidth || 1080,
          screenHeight: screenModel.screenHeight || 2400,
          deviceModel: deviceId || 'Connected Android Device',
          screenshotBase64: undefined,
        },
      });
      setSavedFixtureNotification(result);
    } catch (err: any) {
      console.error('[INSPECTOR:SAVE_FIXTURE_ERROR]', err);
      setSaveFixtureError(err?.message || String(err));
    } finally {
      setIsSavingFixture(false);
    }
  };

  const handleOpenSavedFolder = async (folderPath: string) => {
    try {
      await invoke('open_folder_path', { path: folderPath });
    } catch (err: any) {
      console.error('[INSPECTOR:OPEN_FOLDER_ERROR]', err);
      setSaveFixtureError(err?.message || String(err));
    }
  };

  // Interactive Fixture Labeling State (Replay Harness)
  const [isLabeling, setIsLabeling] = useState(false);
  const [labelingSuccessMsg, setLabelingSuccessMsg] = useState<string | null>(null);
  const [labelingErrorMsg, setLabelingErrorMsg] = useState<string | null>(null);
  const [labelingTargetName, setLabelingTargetName] = useState<string>('');
  const [showCorrectionOptions, setShowCorrectionOptions] = useState(false);

  const ensureSavedFixtureFolder = async (): Promise<string> => {
    if (savedFixtureNotification?.folderPath) {
      return savedFixtureNotification.folderPath;
    }
    if (!screenModel) throw new Error('Screen model bulunamadı.');
    const result = await invoke<{
      folderPath: string;
      xmlFile: string;
      screenshotFile?: string;
      metaFile: string;
      expectedFile: string;
    }>('save_screen_fixture', {
      payload: {
        deviceId: deviceId || screenModel.deviceId || '',
        packageName: screenModel.packageName || '',
        rawXml: screenModel.rawXml || '',
        xmlSizeBytes: screenModel.xmlSizeBytes || screenModel.rawXml?.length || 0,
        xmlHash: screenModel.xmlHash || '',
        screenWidth: screenModel.screenWidth || 1080,
        screenHeight: screenModel.screenHeight || 2400,
        deviceModel: deviceId || 'Connected Android Device',
        screenshotBase64: undefined,
      },
    });
    setSavedFixtureNotification(result);
    return result.folderPath;
  };

  const handleLabelExpected = async (expected: { found: true; bounds: [number, number, number, number] } | { found: false }) => {
    if (!screenModel) return;
    setIsLabeling(true);
    setLabelingSuccessMsg(null);
    setLabelingErrorMsg(null);

    try {
      const parsedTarget: Target = JSON.parse(targetJsonInput);
      const folderPath = await ensureSavedFixtureFolder();
      
      const defaultName = parsedTarget.label 
        ? parsedTarget.label.toLowerCase().replace(/[^a-z0-9]/g, '_')
        : `${parsedTarget.role || parsedTarget.kind.toLowerCase()}_target`;
      
      const entryName = (labelingTargetName.trim() || defaultName).replace(/[^a-zA-Z0-9_\-]/g, '_');

      await invoke('append_expected_target', {
        payload: {
          folderPath,
          entry: {
            name: entryName,
            target: parsedTarget,
            expected,
          },
        },
      });

      setLabelingSuccessMsg(`✓ "${entryName}" expected.json dosyasına kaydedildi.`);
      setShowCorrectionOptions(false);
    } catch (err: any) {
      console.error('[INSPECTOR:LABEL_ERROR]', err);
      setLabelingErrorMsg(err?.message || String(err));
    } finally {
      setIsLabeling(false);
    }
  };

  // Swipe test debug state
  const [isTestingSwipe, setIsTestingSwipe] = useState(false);
  const [swipeDebugResult, setSwipeDebugResult] = useState<{
    containerId: string;
    direction: 'LEFT' | 'RIGHT';
    mode: 'SMART' | 'RAW';
    adbCommand: string;
    status: 'SWIPE_EFFECT_CONFIRMED' | 'SWIPE_NO_EFFECT';
    movingChildren: { label: string; beforeX: number; afterX: number; deltaX: number }[];
    beforeSample: string[];
    afterSample: string[];
    durationMs: number;
    reason: string;
  } | null>(null);

  // Analyze all scroll containers in current screen model via unified ScreenMap
  const scrollContainers = useMemo(() => {
    if (!screenModel) return [];
    return ScreenMap.getScrollContainers(screenModel);
  }, [screenModel]);

  useEffect(() => {
    if (scrollContainers && scrollContainers.length > 0) {
      console.log(`[INSPECTOR:SCROLL_REGISTRY] Total scroll containers: ${scrollContainers.length}`);
      scrollContainers.forEach((c) => {
        console.log(
          `[INSPECTOR:SCROLL_REGISTRY] container stableKey="${c.stableKey}" context="${c.semanticContext}" direction=${c.inferredDirection} bounds=[${c.bounds.join(', ')}] nativeScrollable=${c.nativeScrollable}`
        );
      });
    }
  }, [scrollContainers]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchInput.trim()) {
      onSearchElement(searchInput.trim());
    }
  };

  const toggleContainerExpand = (id: string) => {
    setExpandedContainers((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSelectContainer = (container: ScrollContainerInfo) => {
    if (onSelectScrollContainer) {
      onSelectScrollContainer(container);
    }
    const rawEl = screenModel?.elements.find((e) => e.id === container.id);
    if (rawEl) {
      onSelectElement(rawEl);
    }
  };

  // Perform physical test swipe inside container bounds with exact device coordinates via shared executor
  const handleTestSwipe = async (
    container: ScrollContainerInfo,
    direction: 'LEFT' | 'RIGHT',
    mode: 'SMART' | 'RAW' = 'SMART'
  ) => {
    if (!deviceId || !screenModel) return;

    setIsTestingSwipe(true);
    setSwipeDebugResult(null);

    try {
      const result = await ContainerExplorer.executeScrollContainerSwipe(
        deviceId,
        container,
        direction,
        {
          currentScreen: screenModel,
          onLog: (m) => console.log(m),
        }
      );

      setSwipeDebugResult({
        containerId: container.id,
        direction,
        mode,
        adbCommand: result.adbCommand,
        status: result.status,
        movingChildren: result.verification.movingChildren || [],
        beforeSample: result.verification.beforeSample,
        afterSample: result.verification.afterSample,
        durationMs: result.settleDurationMs,
        reason: result.reason,
      });

      // Trigger fresh inspection in UI
      onInspectScreen();
    } catch (err: any) {
      setSwipeDebugResult({
        containerId: container.id,
        direction,
        mode,
        adbCommand: `input swipe ...`,
        status: 'SWIPE_NO_EFFECT',
        movingChildren: [],
        beforeSample: [],
        afterSample: [],
        durationMs: 0,
        reason: `Kaydırma eylemi hatası: ${err.message || err}`,
      });
    } finally {
      setIsTestingSwipe(false);
    }
  };

  const filteredElements = useMemo(() => {
    if (!screenModel) return [];

    return screenModel.elements.filter((el) => {
      // Role filter
      if (roleFilter !== 'ALL' && roleFilter !== 'SCROLLABLE') {
        if (el.role !== roleFilter) return false;
      }

      // Clickable filter
      if (onlyClickable && !el.clickable) {
        return false;
      }

      // Local query filter
      if (searchInput.trim()) {
        const query = searchInput.toLowerCase();
        const textMatch = el.text?.toLowerCase().includes(query);
        const descMatch = el.contentDescription?.toLowerCase().includes(query);
        const idMatch = el.resourceId?.toLowerCase().includes(query);
        const classMatch = el.className?.toLowerCase().includes(query);
        return textMatch || descMatch || idMatch || classMatch;
      }

      return true;
    });
  }, [screenModel, roleFilter, onlyClickable, searchInput]);

  const handleResolveTarget = async () => {
    if (!screenModel) return;
    try {
      setIsResolving(true);
      setResolveError(null);
      const parsedTarget: Target = JSON.parse(targetJsonInput);
      const snapshot = ScreenSnapshotObserver.observe(screenModel);
      const result = await TargetResolver.resolve(parsedTarget, snapshot);
      setResolveResult(result);

      if (result.found && result.element) {
        const rawEl = screenModel.elements.find((e) => e.id === result.element?.id) || result.element.raw;
        if (rawEl) {
          onSelectElement(rawEl);
        }
      }
    } catch (err: any) {
      setResolveError(err.message || 'Geçersiz Target JSON formatı');
    } finally {
      setIsResolving(false);
    }
  };

  const snapshot = useMemo(() => {
    if (!screenModel) return null;
    return ScreenSnapshotObserver.observe(screenModel);
  }, [screenModel]);

  const roles: { key: string; label: string }[] = [
    { key: 'ALL', label: 'Tümü' },
    { key: 'SCROLLABLE', label: `Kaydırılabilir (${scrollContainers.length})` },
    { key: 'TEST_TARGET', label: '🎯 Hedef Test Et' },
    { key: 'BUTTON', label: 'Buton' },
    { key: 'INPUT', label: 'Girdi' },
    { key: 'TEXT', label: 'Metin' },
    { key: 'CHECKBOX', label: 'Seçim Kutusu' },
    { key: 'SWITCH', label: 'Anahtar' },
    { key: 'LIST', label: 'Liste' },
  ];

  return (
    <div className="flex flex-col h-full bg-[#161a22] border-l border-[#303c4a] text-xs select-none">
      {/* 1. Header & Primary Action */}
      <div className="p-4 border-b border-[#303c4a] bg-[#1f2833]/60 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-white font-bold tracking-wide">
            <Scan size={16} className="text-[#66fcf1]" />
            <span>SCREEN INTELLIGENCE</span>
          </div>
          <div className="flex items-center gap-1.5">
            {screenModel && (
              <button
                onClick={handleSaveSnapshot}
                disabled={isSavingFixture}
                title="Mevcut ekranı fixture klasörüne kaydet (XML, PNG, meta.json, expected.json)"
                className="flex items-center gap-1 px-2.5 py-1 bg-[#0b0c10] text-[#4ade80] border border-[#303c4a] hover:border-[#4ade80]/60 hover:bg-[#4ade80]/10 disabled:opacity-50 rounded text-[11px] font-mono transition-colors shadow-sm"
              >
                {isSavingFixture ? <Loader2 size={12} className="animate-spin text-[#4ade80]" /> : <Download size={12} />}
                <span>{isSavingFixture ? 'Kaydediliyor...' : 'Kaydet'}</span>
              </button>
            )}
            <button
              onClick={onToggleOverlay}
              title={showOverlay ? 'Görsel Katmanı Gizle' : 'Görsel Katmanı Göster'}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-mono transition-colors border ${
                showOverlay
                  ? 'bg-[#66fcf1]/15 text-[#66fcf1] border-[#66fcf1]/40'
                  : 'bg-[#0b0c10] text-[#8a95a5] border-[#303c4a] hover:text-white'
              }`}
            >
              {showOverlay ? <Eye size={13} /> : <EyeOff size={13} />}
              <span>Overlay</span>
            </button>
          </div>
        </div>

        {/* Fixture Save Success Notification Banner */}
        {savedFixtureNotification && (
          <div className="bg-emerald-950/90 border border-emerald-500/60 text-emerald-200 p-3 rounded-lg flex flex-col gap-2 shadow-lg animate-in fade-in duration-200">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-400 font-bold text-xs">
                <CheckCircle2 size={16} />
                <span>Fixture Başarıyla Kaydedildi!</span>
              </div>
              <button
                onClick={() => setSavedFixtureNotification(null)}
                className="text-emerald-400 hover:text-white p-0.5 rounded transition-colors"
                title="Kapat"
              >
                <X size={14} />
              </button>
            </div>
            <div className="text-[11px] font-mono text-emerald-300 break-all bg-black/60 p-2 rounded border border-emerald-500/30 select-text">
              📁 {savedFixtureNotification.folderPath}
            </div>
            <div className="flex items-center justify-between gap-2 text-[10px] text-emerald-400/90 pt-0.5">
              <span>✓ snapshot.xml, screenshot.png, meta.json, expected.json</span>
              <button
                onClick={() => handleOpenSavedFolder(savedFixtureNotification.folderPath)}
                className="flex items-center gap-1.5 px-3 py-1 bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded text-[11px] transition-colors shadow"
              >
                <FolderOpen size={13} />
                <span>Klasörü Aç</span>
              </button>
            </div>
          </div>
        )}

        {/* Fixture Save Error Notification Banner */}
        {saveFixtureError && (
          <div className="bg-red-950/90 border border-red-500/60 text-red-200 p-3 rounded-lg flex flex-col gap-1.5 shadow-lg animate-in fade-in duration-200">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-red-400 font-bold text-xs">
                <AlertTriangle size={16} />
                <span>Fixture Kaydetme Başarısız!</span>
              </div>
              <button
                onClick={() => setSaveFixtureError(null)}
                className="text-red-400 hover:text-white p-0.5 rounded transition-colors"
                title="Kapat"
              >
                <X size={14} />
              </button>
            </div>
            <div className="text-[11px] font-mono text-red-300 break-all bg-black/50 p-2 rounded border border-red-500/30 select-text">
              {saveFixtureError}
            </div>
          </div>
        )}

        {/* Big Inspect Button */}
        <button
          onClick={onInspectScreen}
          disabled={isInspecting}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-[#66fcf1] hover:bg-[#45a29e] disabled:opacity-50 text-black font-bold rounded-lg transition-all shadow-md shadow-[#66fcf1]/10 text-xs font-mono"
        >
          {isInspecting ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              <span>Ekran İnceleniyor (UI Dump)...</span>
            </>
          ) : (
            <>
              <Scan size={14} />
              <span>EKRANI İNCELE (INSPECT)</span>
            </>
          )}
        </button>

        {/* Screen Metadata Bar (Interactive Filters) */}
        {screenModel ? (
          <div className="space-y-1.5">
            <div className="grid grid-cols-3 gap-2 bg-[#0b0c10] p-2 rounded-lg border border-[#303c4a] text-center font-mono text-[11px]">
              <div
                onClick={() => setRoleFilter('ALL')}
                className={`cursor-pointer p-1 rounded transition-colors ${roleFilter === 'ALL' ? 'bg-[#1f2833] border border-[#66fcf1]/30' : 'hover:bg-[#1f2833]/50'}`}
              >
                <span className="text-[#8a95a5] block text-[9px] uppercase">Öğeler</span>
                <span className="text-white font-bold">{screenModel.elementCount}</span>
              </div>
              <div
                onClick={() => {
                  setRoleFilter('BUTTON');
                  setOnlyClickable(true);
                }}
                className={`cursor-pointer p-1 rounded border-x border-[#303c4a] transition-colors ${onlyClickable ? 'bg-[#1f2833] border border-[#4ade80]/30' : 'hover:bg-[#1f2833]/50'}`}
              >
                <span className="text-[#8a95a5] block text-[9px] uppercase">Tıklanabilir</span>
                <span className="text-[#4ade80] font-bold">{screenModel.clickableElementCount}</span>
              </div>
              <div
                onClick={() => setRoleFilter('SCROLLABLE')}
                className={`cursor-pointer p-1 rounded transition-colors ${roleFilter === 'SCROLLABLE' ? 'bg-[#38bdf8]/20 border border-[#38bdf8]/40' : 'hover:bg-[#1f2833]/50'}`}
              >
                <span className="text-[#8a95a5] block text-[9px] uppercase">Kaydırılabilir</span>
                <span className="text-[#38bdf8] font-bold">{scrollContainers.length}</span>
              </div>
            </div>

            <div className="flex items-center justify-between text-[10px] text-[#8a95a5] font-mono px-1">
              <span className="truncate max-w-[170px]" title={screenModel.packageName}>
                📦 <span className="text-gray-300 font-semibold">{screenModel.packageName || 'Bilinmiyor'}</span>
              </span>
              <span className="text-[#66fcf1]">
                ⏱️ {screenModel.timestamp ? new Date(screenModel.timestamp).toTimeString().split(' ')[0] + '.' + String(new Date(screenModel.timestamp).getMilliseconds()).padStart(3, '0') : '-'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[9px] text-[#8a95a5] font-mono px-1 border-t border-[#303c4a]/50 pt-1">
              <span>
                📄 XML: <span className="text-gray-300 font-semibold">{screenModel.xmlSizeBytes ? `${screenModel.xmlSizeBytes} B` : (screenModel.rawXml ? `${screenModel.rawXml.length} B` : '-')}</span>
              </span>
              <span>
                Hash: <span className="text-[#a78bfa] font-semibold">#{screenModel.xmlHash || '--------'}</span>
              </span>
            </div>
            {snapshot?.webRegions && snapshot.webRegions.length > 0 && (
              <div className="flex items-center justify-between text-[9px] text-[#f59e0b] font-mono px-1 border-t border-[#303c4a]/50 pt-1">
                <span>
                  🌐 WebView: {snapshot.webRegions.length} ({snapshot.webRegions.filter((w) => w.isOpaque).length} Opak)
                </span>
                <span className="text-gray-400">
                  [{snapshot.webRegions[0].bounds.join(', ')}]
                </span>
              </div>
            )}
            {snapshot?.foregroundLayers && snapshot.foregroundLayers.length > 0 && (
              <div className="flex items-center justify-between text-[9px] text-[#ec4899] font-mono px-1 border-t border-[#303c4a]/50 pt-1">
                <span>
                  🪟 Ön Katman: {snapshot.foregroundLayers.length} ({snapshot.foregroundLayers.map((l) => l.type).join(', ')})
                </span>
                <span className="text-gray-400">
                  [{snapshot.foregroundLayers[0].bounds.join(', ')}]
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="text-[11px] text-[#8a95a5] text-center italic py-1">
            Ekrandaki UI öğelerini çıkarmak için "Ekranı İncele" butonuna basın.
          </div>
        )}
      </div>

      {/* 2. Deterministic Element Search */}
      <div className="p-3 border-b border-[#303c4a] bg-[#161a22]">
        <form onSubmit={handleSearchSubmit} className="relative">
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Öğe Ara (Örn: Buton, Giriş Yap, ID)..."
            className="w-full bg-[#0b0c10] border border-[#303c4a] rounded-lg pl-8 pr-16 py-1.5 text-white text-xs placeholder-[#8a95a5] focus:outline-none focus:border-[#66fcf1] font-sans transition-colors"
          />
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8a95a5]" />
          <button
            type="submit"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2 py-0.5 bg-[#1f2833] hover:bg-[#2c394b] text-[#66fcf1] rounded text-[10px] font-mono border border-[#303c4a]"
          >
            Bul
          </button>
        </form>

        {/* Match Result Banner if Search Found */}
        {searchResult && (
          <div className="mt-2.5 p-2.5 bg-[#66fcf1]/10 border border-[#66fcf1]/40 rounded-lg animate-fade-in">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] text-[#66fcf1] font-bold flex items-center gap-1 font-mono">
                <Sparkles size={12} /> EŞLEŞEN ÖĞE ({searchResult.confidenceScore}%)
              </span>
              <span className="text-[10px] text-[#8a95a5] font-mono">{searchResult.matchReason}</span>
            </div>
            <div className="text-white font-medium truncate mb-2">
              {searchResult.element.text || searchResult.element.contentDescription || searchResult.element.resourceId}
            </div>
            <div className="flex items-center justify-between pt-1 border-t border-[#66fcf1]/20">
              <span className="text-[10px] font-mono text-[#8a95a5]">
                ({searchResult.element.centerX}, {searchResult.element.centerY})
              </span>
              <div className="flex gap-1.5">
                <button
                  onClick={() => onSelectElement(searchResult.element)}
                  className="px-2 py-1 bg-[#1f2833] hover:bg-[#2c394b] text-white rounded text-[10px] border border-[#303c4a]"
                >
                  Vurgula
                </button>
                <button
                  onClick={() => onTapElement(searchResult.element)}
                  disabled={isPerformingAction}
                  className="px-2.5 py-1 bg-[#66fcf1] hover:bg-[#45a29e] text-black font-bold rounded text-[10px] flex items-center gap-1 shadow-sm"
                >
                  <MousePointerClick size={11} />
                  Dokun (Tap)
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3. Selected Element Details Card */}
      {selectedElement && roleFilter !== 'SCROLLABLE' && (
        <div className="p-3 border-b border-[#303c4a] bg-[#1f2833]/80 animate-fade-in">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <Crosshair size={13} className="text-[#66fcf1]" />
              <span className="text-white font-bold text-[11px]">SEÇİLİ ÖĞE DETAYI</span>
            </div>
            <span className="px-1.5 py-0.5 rounded bg-[#66fcf1]/20 text-[#66fcf1] font-mono text-[10px] font-bold">
              {selectedElement.role}
            </span>
          </div>

          <div className="space-y-1.5 font-mono text-[11px]">
            {selectedElement.text && (
              <div className="truncate">
                <span className="text-[#8a95a5]">Text: </span>
                <span className="text-white font-semibold">"{selectedElement.text}"</span>
              </div>
            )}
            {selectedElement.contentDescription && (
              <div className="truncate">
                <span className="text-[#8a95a5]">Desc: </span>
                <span className="text-gray-300">"{selectedElement.contentDescription}"</span>
              </div>
            )}
            {selectedElement.resourceId && (
              <div className="truncate">
                <span className="text-[#8a95a5]">ID: </span>
                <span className="text-[#66fcf1]">{selectedElement.resourceId}</span>
              </div>
            )}
            <div className="truncate text-[10px] text-[#8a95a5]">
              Class: <span className="text-gray-400">{selectedElement.className.split('.').pop()}</span>
            </div>
            <div className="flex items-center justify-between text-[10px] text-[#8a95a5] pt-1">
              <span>
                Koordinat: ({selectedElement.centerX}, {selectedElement.centerY})
              </span>
              <span>
                Boyut: [{selectedElement.bounds[2] - selectedElement.bounds[0]}x
                {selectedElement.bounds[3] - selectedElement.bounds[1]}]
              </span>
            </div>
          </div>

          <div className="mt-3 flex gap-2">
            <button
              onClick={() => onTapElement(selectedElement)}
              disabled={isPerformingAction}
              className="flex-1 py-1.5 bg-[#66fcf1] hover:bg-[#45a29e] disabled:opacity-50 text-black font-bold rounded text-xs flex items-center justify-center gap-1.5 transition-colors shadow-sm font-mono"
            >
              <MousePointerClick size={13} />
              <span>ÖĞEYE DOKUN (TAP)</span>
            </button>
            <button
              onClick={() => onSelectElement(null)}
              className="px-3 py-1.5 bg-[#0b0c10] hover:bg-[#1f2833] text-[#8a95a5] hover:text-white rounded text-xs border border-[#303c4a]"
            >
              Kapat
            </button>
          </div>
        </div>
      )}

      {/* 4. Filters Bar */}
      <div className="p-2 border-b border-[#303c4a] bg-[#161a22] flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-1 overflow-x-auto">
          <Filter size={12} className="text-[#8a95a5] shrink-0 ml-1 mr-1" />
          {roles.map((r) => (
            <button
              key={r.key}
              onClick={() => setRoleFilter(r.key)}
              className={`px-2 py-0.5 rounded text-[10px] whitespace-nowrap transition-colors ${
                roleFilter === r.key
                  ? r.key === 'SCROLLABLE'
                    ? 'bg-[#38bdf8] text-black font-bold'
                    : 'bg-[#66fcf1] text-black font-bold'
                  : 'bg-[#1f2833] text-[#8a95a5] hover:text-white'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
        {roleFilter !== 'SCROLLABLE' && (
          <label className="flex items-center gap-1 text-[10px] text-[#8a95a5] hover:text-white cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={onlyClickable}
              onChange={(e) => setOnlyClickable(e.target.checked)}
              className="rounded border-[#303c4a] text-[#66fcf1] focus:ring-0"
            />
            <span>Tıklanabilir</span>
          </label>
        )}
      </div>

      {/* 5. Main Content: Scrollable Containers vs Element Tree vs Target Resolver Test */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {roleFilter === 'TEST_TARGET' ? (
          /* TARGET RESOLVER DEBUG VIEW */
          <div className="space-y-3 animate-fade-in font-sans">
            <div className="p-3 bg-[#1f2833]/70 border border-[#303c4a] rounded-xl space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-white font-bold text-xs flex items-center gap-1.5 font-mono">
                  <Crosshair size={14} className="text-[#66fcf1]" />
                  HEDEF ÇÖZÜMLEME TESTİ (RESOLVER)
                </span>
                <span className="text-[10px] text-[#8a95a5] font-mono">Eylemsiz Deneme</span>
              </div>

              {/* Quick Presets */}
              <div className="space-y-1">
                <span className="text-[10px] text-[#8a95a5] font-mono block">Hazır Şablonlar:</span>
                <div className="flex flex-wrap gap-1">
                  <button
                    onClick={() =>
                      setTargetJsonInput(
                        JSON.stringify(
                          {
                            kind: 'ICON',
                            role: 'CLOSE',
                            synonyms: ['Kapat', 'Close', 'X', 'Çarpı'],
                            region: 'TOP_RIGHT',
                          },
                          null,
                          2
                        )
                      )
                    }
                    className="px-2 py-0.5 bg-[#0b0c10] hover:bg-[#161a22] text-[#f87171] border border-[#303c4a] rounded text-[10px] font-mono"
                  >
                    Kapat İkonu (Sağ Üst)
                  </button>
                  <button
                    onClick={() =>
                      setTargetJsonInput(
                        JSON.stringify(
                          {
                            kind: 'ICON',
                            role: 'BACK',
                            synonyms: ['Geri', 'Back', '<'],
                            region: 'TOP_LEFT',
                          },
                          null,
                          2
                        )
                      )
                    }
                    className="px-2 py-0.5 bg-[#0b0c10] hover:bg-[#161a22] text-[#38bdf8] border border-[#303c4a] rounded text-[10px] font-mono"
                  >
                    Geri İkonu (Sol Üst)
                  </button>
                  <button
                    onClick={() =>
                      setTargetJsonInput(
                        JSON.stringify(
                          {
                            kind: 'ICON',
                            role: 'SEARCH',
                            synonyms: ['Ara', 'Search', 'Bul'],
                            region: 'TOP',
                          },
                          null,
                          2
                        )
                      )
                    }
                    className="px-2 py-0.5 bg-[#0b0c10] hover:bg-[#161a22] text-[#fbbf24] border border-[#303c4a] rounded text-[10px] font-mono"
                  >
                    Arama İkonu
                  </button>
                  <button
                    onClick={() =>
                      setTargetJsonInput(
                        JSON.stringify(
                          {
                            kind: 'BUTTON',
                            role: 'CONFIRM',
                            synonyms: ['Tamam', 'Evet', 'Onayla', 'OK', 'Confirm'],
                            region: 'ANY',
                            inDialog: true,
                          },
                          null,
                          2
                        )
                      )
                    }
                    className="px-2 py-0.5 bg-[#0b0c10] hover:bg-[#161a22] text-[#4ade80] border border-[#303c4a] rounded text-[10px] font-mono"
                  >
                    Dialog Onay Butonu
                  </button>
                  <button
                    onClick={() =>
                      setTargetJsonInput(
                        JSON.stringify(
                          {
                            kind: 'BUTTON',
                            role: 'CANCEL',
                            synonyms: ['İptal', 'Vazgeç', 'Hayır', 'Cancel'],
                            region: 'ANY',
                            inDialog: true,
                          },
                          null,
                          2
                        )
                      )
                    }
                    className="px-2 py-0.5 bg-[#0b0c10] hover:bg-[#161a22] text-[#c084fc] border border-[#303c4a] rounded text-[10px] font-mono"
                  >
                    Dialog İptal Butonu
                  </button>
                  <button
                    onClick={() =>
                      setTargetJsonInput(
                        JSON.stringify(
                          {
                            kind: 'BUTTON',
                            role: 'ACTION',
                            label: 'Devam Et',
                            region: 'ANY',
                          },
                          null,
                          2
                        )
                      )
                    }
                    className="px-2 py-0.5 bg-[#0b0c10] hover:bg-[#161a22] text-[#a3e635] border border-[#303c4a] rounded text-[10px] font-mono"
                  >
                    Metin Butonu ("Devam Et")
                  </button>
                </div>
              </div>

              {/* Target JSON Textarea */}
              <div className="space-y-1">
                <span className="text-[10px] text-[#8a95a5] font-mono block">Target JSON:</span>
                <textarea
                  value={targetJsonInput}
                  onChange={(e) => setTargetJsonInput(e.target.value)}
                  rows={7}
                  className="w-full bg-[#0b0c10] border border-[#303c4a] rounded-lg p-2 font-mono text-[11px] text-green-400 focus:outline-none focus:border-[#66fcf1]"
                />
              </div>

              {resolveError && (
                <div className="p-2 bg-red-900/30 border border-red-500/50 rounded text-red-300 text-[11px] font-mono">
                  {resolveError}
                </div>
              )}

              {/* Action Button */}
              <button
                onClick={handleResolveTarget}
                disabled={isResolving || !screenModel}
                className="w-full py-2 bg-[#66fcf1] hover:bg-[#45a29e] disabled:opacity-50 text-black font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 font-mono text-xs shadow-md shadow-[#66fcf1]/10"
              >
                {isResolving ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Çözümleniyor...</span>
                  </>
                ) : (
                  <>
                    <Crosshair size={13} />
                    <span>HEDEFİ ÇÖZÜMLE (RESOLVE TARGET)</span>
                  </>
                )}
              </button>
            </div>

            {/* Resolve Result Card */}
            {resolveResult && (
              <div className="p-3 bg-[#0b0c10] border border-[#303c4a] rounded-xl space-y-2.5 animate-fade-in font-mono">
                <div className="flex items-center justify-between pb-2 border-b border-[#303c4a]">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                        resolveResult.found
                          ? 'bg-[#4ade80]/20 text-[#4ade80] border border-[#4ade80]/40'
                          : 'bg-red-500/20 text-red-400 border border-red-500/40'
                      }`}
                    >
                      {resolveResult.found ? '✓ TARGET_FOUND' : '✗ NOT_FOUND'}
                    </span>
                    {resolveResult.resolutionType && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                          resolveResult.resolutionType === 'VISUAL'
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                            : resolveResult.resolutionType === 'AI_SOM'
                            ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                            : resolveResult.resolutionType === 'CACHE'
                            ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                            : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        }`}
                      >
                        {resolveResult.resolutionType === 'VISUAL'
                          ? '👁️ VISUAL (WebView)'
                          : resolveResult.resolutionType}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-[#8a95a5]">
                    Güven: {Math.round(resolveResult.confidence * 100)}%
                  </span>
                </div>

                {resolveResult.found && resolveResult.element && (
                  <div className="p-2.5 bg-[#1f2833]/80 border border-[#66fcf1]/30 rounded-lg space-y-1.5 text-[11px]">
                    <div className="text-white font-bold text-xs truncate">
                      🏆 Seçilen: "{resolveResult.element.text || resolveResult.element.contentDescription || resolveResult.element.resourceId || 'İsimsiz Öğe'}"
                    </div>
                    <div className="text-[#8a95a5] text-[10px]">
                      ID: <span className="text-[#66fcf1]">{resolveResult.element.id}</span>
                      {resolveResult.element.resourceId && (
                        <span> (#{resolveResult.element.resourceId.split('/').pop()})</span>
                      )}
                    </div>
                    <div className="text-[#8a95a5] text-[10px]">
                      Koordinat: ({resolveResult.tapCoordinates?.[0]}, {resolveResult.tapCoordinates?.[1]}) |
                      Bounds: [{resolveResult.element.bounds.join(', ')}]
                    </div>
                    {resolveResult.visualBox && (
                      <div className="text-[10px] text-[#fbbf24]">
                        👁️ Görsel Kutu (WebView DOM): [{resolveResult.visualBox.join(', ')}]
                      </div>
                    )}
                    <div className="text-[10px] text-[#34d399] pt-1">
                      Neden: {resolveResult.decision.reason}
                    </div>
                  </div>
                )}

                {!resolveResult.found && (
                  <div className="p-2.5 bg-red-950/40 border border-red-500/40 rounded-lg space-y-1 text-[11px]">
                    <div className="text-red-300 font-bold text-xs flex items-center gap-1.5">
                      <AlertTriangle size={13} className="text-red-400" />
                      <span>Hedef Bulunamadı (NOT_FOUND)</span>
                    </div>
                    <div className="text-[10px] text-red-200/90 pt-0.5 font-mono">
                      {resolveResult.decision.reason}
                    </div>
                  </div>
                )}

                {/* Candidate Breakdown */}
                {resolveResult.decision.candidates.length > 0 ? (
                  <div className="space-y-1.5 pt-1">
                    <span className="text-[10px] text-[#8a95a5] block font-bold">
                      Adaylar ve Skor Dağılımı ({resolveResult.decision.candidates.length}):
                    </span>
                    <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
                      {resolveResult.decision.candidates.map((cand, idx) => (
                        <div
                          key={cand.elementId}
                          onClick={() => {
                            const raw = screenModel?.elements.find((e) => e.id === cand.element.id) || cand.element.raw;
                            if (raw) onSelectElement(raw);
                          }}
                          className={`p-2 rounded border text-[10px] cursor-pointer transition-colors ${
                            resolveResult.element?.id === cand.elementId
                              ? 'bg-[#66fcf1]/15 border-[#66fcf1] text-white'
                              : 'bg-[#161a22] hover:bg-[#1f2833] border-[#303c4a] text-[#8a95a5]'
                          }`}
                        >
                          <div className="flex items-center justify-between font-bold mb-0.5">
                            <span className="text-white truncate max-w-[180px]">
                              #{idx + 1} {cand.element.text || cand.element.contentDescription || cand.element.resourceId || cand.element.id}
                            </span>
                            <span className="text-[#66fcf1] font-mono">{cand.totalScore} puan</span>
                          </div>
                          <div className="text-[9px] text-[#8a95a5] truncate">
                            {cand.reasons.join(' | ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="p-2 bg-[#161a22] border border-[#303c4a] rounded text-[10px] text-[#8a95a5] italic text-center font-mono">
                    0 Aday (Zorunlu leksikal/rol kanıtı eşleşmedi)
                  </div>
                )}

                {/* Interactive Fixture Ground-Truth Labeling (Replay Harness) */}
                <div className="pt-2 border-t border-[#303c4a] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-[#66fcf1] font-bold flex items-center gap-1 font-mono">
                      <Sparkles size={11} />
                      FIXTURE ETİKETLE (HARNESS GROUND TRUTH)
                    </span>
                    {savedFixtureNotification && (
                      <span className="text-[9px] text-[#34d399] font-mono">✓ Fixture Hazır</span>
                    )}
                  </div>

                  {/* Target Name Input */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-[#8a95a5] shrink-0 font-mono">Etiket Adı:</span>
                    <input
                      type="text"
                      value={labelingTargetName}
                      onChange={(e) => setLabelingTargetName(e.target.value)}
                      placeholder="örn: phone_input / close_btn"
                      className="flex-1 bg-[#161a22] border border-[#303c4a] rounded px-2 py-1 text-[10px] text-white font-mono focus:outline-none focus:border-[#66fcf1]"
                    />
                  </div>

                  {/* Primary Action Buttons */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => {
                        if (resolveResult.found && resolveResult.element) {
                          handleLabelExpected({
                            found: true,
                            bounds: resolveResult.element.bounds,
                          });
                        } else if (resolveResult.visualBox) {
                          handleLabelExpected({
                            found: true,
                            bounds: resolveResult.visualBox,
                          });
                        } else {
                          handleLabelExpected({ found: false });
                        }
                      }}
                      disabled={isLabeling}
                      className="py-1.5 px-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold rounded text-[10px] flex items-center justify-center gap-1 shadow-sm font-mono transition-colors"
                    >
                      {isLabeling ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
                      <span>✓ Doğru (Kaydet)</span>
                    </button>

                    <button
                      onClick={() => setShowCorrectionOptions(!showCorrectionOptions)}
                      disabled={isLabeling}
                      className="py-1.5 px-2 bg-[#1f2833] hover:bg-[#303c4a] border border-red-500/50 text-red-300 font-bold rounded text-[10px] flex items-center justify-center gap-1 shadow-sm font-mono transition-colors"
                    >
                      <X size={11} />
                      <span>✗ Yanlış (Düzelt)</span>
                    </button>
                  </div>

                  {/* Correction Sub-panel */}
                  {showCorrectionOptions && (
                    <div className="p-2 bg-[#161a22] border border-[#303c4a] rounded-lg space-y-2 animate-fade-in text-[10px] font-mono">
                      <div className="text-[#8a95a5] font-bold">Düzeltme Seçeneği Belirleyin:</div>
                      
                      {selectedElement ? (
                        <button
                          onClick={() => {
                            handleLabelExpected({
                              found: true,
                              bounds: selectedElement.bounds,
                            });
                          }}
                          disabled={isLabeling}
                          className="w-full text-left p-2 bg-[#1f2833] hover:bg-[#303c4a] border border-[#66fcf1]/50 rounded text-white space-y-0.5"
                        >
                          <div className="text-[#66fcf1] font-bold">
                            👉 Seçili Öğeyi Beklenen Yap: {selectedElement.id}
                          </div>
                          <div className="text-[#8a95a5] text-[9px] truncate">
                            "{selectedElement.text || selectedElement.contentDescription || selectedElement.resourceId || 'Öğe'}" | [{selectedElement.bounds.join(', ')}]
                          </div>
                        </button>
                      ) : (
                        <div className="text-amber-400/90 text-[9px] p-1.5 bg-amber-950/30 border border-amber-500/30 rounded">
                          💡 Ekrandan veya aday listesinden doğru elemana tıklayıp seçin, ardından beklenen olarak kaydedin.
                        </div>
                      )}

                      <button
                        onClick={() => handleLabelExpected({ found: false })}
                        disabled={isLabeling}
                        className="w-full py-1.5 px-2 bg-red-950/40 hover:bg-red-900/50 border border-red-500/50 text-red-300 font-bold rounded text-[10px] flex items-center justify-center gap-1 font-mono"
                      >
                        <span>Hiçbiri / Bulunmamalı (NOT_FOUND Bekle)</span>
                      </button>
                    </div>
                  )}

                  {/* Feedback Messages */}
                  {labelingSuccessMsg && (
                    <div className="p-1.5 bg-emerald-950/40 border border-emerald-500/50 rounded text-emerald-300 text-[10px] font-mono flex items-center gap-1 animate-fade-in">
                      <CheckCircle2 size={11} className="text-emerald-400 shrink-0" />
                      <span className="truncate">{labelingSuccessMsg}</span>
                    </div>
                  )}
                  {labelingErrorMsg && (
                    <div className="p-1.5 bg-red-950/40 border border-red-500/50 rounded text-red-300 text-[10px] font-mono flex items-center gap-1 animate-fade-in">
                      <AlertTriangle size={11} className="text-red-400 shrink-0" />
                      <span className="truncate">{labelingErrorMsg}</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : roleFilter === 'SCROLLABLE' ? (
          /* SCROLLABLE INTELLIGENCE VIEW (V0.9.1) */
          scrollContainers.length > 0 ? (
            scrollContainers.map((container, cIdx) => {
              const isSelected = selectedScrollContainer?.id === container.id;
              const isExpanded = expandedContainers[container.id] ?? true;

              return (
                <div
                  key={container.id}
                  onClick={() => handleSelectContainer(container)}
                  className={`p-3 rounded-xl border transition-all cursor-pointer space-y-2.5 ${
                    isSelected
                      ? 'bg-[#38bdf8]/15 border-[#38bdf8] shadow-md shadow-[#38bdf8]/20'
                      : 'bg-[#1f2833]/60 hover:bg-[#1f2833] border-[#303c4a]'
                  }`}
                >
                  {/* Container Header */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-[#38bdf8] text-black font-mono font-bold text-[10px]">
                        SCROLLABLE #{cIdx + 1}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold ${
                          container.inferredDirection === 'HORIZONTAL'
                            ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                            : container.inferredDirection === 'VERTICAL'
                            ? 'bg-purple-500/20 text-purple-400 border border-purple-500/30'
                            : 'bg-gray-700 text-gray-300'
                        }`}
                      >
                        {container.inferredDirection}
                      </span>
                    </div>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleContainerExpand(container.id);
                      }}
                      className="p-1 hover:bg-[#2c394b] rounded text-[#8a95a5] hover:text-white"
                    >
                      {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>
                  </div>

                  {/* Semantic Context Title */}
                  <div className="flex items-center gap-1.5 text-white font-semibold text-xs">
                    {container.inferredDirection === 'HORIZONTAL' ? (
                      <MoveHorizontal size={13} className="text-[#38bdf8]" />
                    ) : (
                      <MoveVertical size={13} className="text-purple-400" />
                    )}
                    <span>{container.semanticContext}</span>
                  </div>

                  {/* Container Key Metrics */}
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px] bg-[#0b0c10] p-2 rounded-lg border border-[#303c4a]/80">
                    <div className="truncate">
                      <span className="text-[#8a95a5]">Class: </span>
                      <span className="text-gray-300">{container.className.split('.').pop()}</span>
                    </div>
                    <div className="truncate">
                      <span className="text-[#8a95a5]">Boyut: </span>
                      <span className="text-[#38bdf8] font-bold">{container.width}x{container.height}px</span>
                    </div>
                    <div className="truncate">
                      <span className="text-[#8a95a5]">Sınırlar: </span>
                      <span className="text-gray-300">[{container.bounds.join(', ')}]</span>
                    </div>
                    <div className="truncate">
                      <span className="text-[#8a95a5]">Native Flag: </span>
                      <span className={container.nativeScrollable ? 'text-[#4ade80] font-bold' : 'text-gray-400'}>
                        {container.nativeScrollable ? 'YES' : 'INFERRED'}
                      </span>
                    </div>
                  </div>

                  {/* Direction Evidence Tooltip / Bullets */}
                  {container.directionEvidence.length > 0 && (
                    <div className="text-[10px] text-[#8a95a5] space-y-0.5 pl-1">
                      <span className="text-[9px] uppercase font-bold text-gray-400 block">Yönlendirme Kanıtları:</span>
                      {container.directionEvidence.map((ev, evIdx) => (
                        <div key={evIdx} className="flex items-center gap-1 text-gray-300 font-mono">
                          <span className="text-[#38bdf8]">•</span>
                          <span>{ev}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Visible & Known Children List */}
                  {isExpanded && (
                    <div className="space-y-1.5 pt-1 border-t border-[#303c4a]/60">
                      <div className="flex items-center justify-between text-[10px] text-[#8a95a5] font-mono">
                        <span>GÖRÜNÜR / BİLİNEN ÖĞELER ({container.children.length})</span>
                      </div>

                      {container.children.length > 0 ? (
                        <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                          {container.children.map((child) => (
                            <div
                              key={child.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectElement(child.raw);
                              }}
                              className="p-1.5 bg-[#0b0c10]/80 hover:bg-[#1f2833] rounded border border-[#303c4a]/50 flex items-center justify-between gap-1 text-[10px] font-mono"
                            >
                              <div className="flex items-center gap-1.5 truncate">
                                <span
                                  className={`px-1 py-0.2 rounded text-[8px] font-bold ${
                                    child.clippingStatus === 'ACTIONABLE'
                                      ? 'bg-[#4ade80]/20 text-[#4ade80]'
                                      : child.clippingStatus === 'VISIBLE'
                                      ? 'bg-[#38bdf8]/20 text-[#38bdf8]'
                                      : child.clippingStatus === 'PARTIALLY_CLIPPED'
                                      ? 'bg-yellow-500/20 text-yellow-400'
                                      : 'bg-red-500/20 text-red-400'
                                  }`}
                                >
                                  {child.clippingStatus}
                                </span>
                                <span className="text-white truncate">
                                  {child.displayText}
                                </span>
                              </div>
                              <span className="text-[#8a95a5] shrink-0 text-[9px]">
                                ({child.centerX},{child.centerY})
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-[10px] text-[#8a95a5] italic py-1">Konteyner içinde doğrudan alt öğe bulunamadı.</div>
                      )}
                    </div>
                  )}

                  {/* Debug Gesture Actions (Engineer Mode) */}
                  <div className="pt-2 border-t border-[#303c4a]/60 space-y-2">
                    <div className="flex items-center justify-between text-[9px] font-mono text-[#8a95a5]">
                      <span>KAYDIRMA KOORDİNATLARI:</span>
                      <span>X: [{container.swipeLeftCoords.start[0]} ➔ {container.swipeLeftCoords.end[0]}]</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleTestSwipe(container, 'LEFT', 'SMART');
                        }}
                        disabled={isTestingSwipe || !deviceId}
                        className="py-1.5 px-2 bg-[#1f2833] hover:bg-[#2c394b] text-[#38bdf8] border border-[#38bdf8]/40 hover:border-[#38bdf8] font-mono font-bold rounded text-[10px] flex items-center justify-center gap-1 transition-all disabled:opacity-50"
                      >
                        {isTestingSwipe ? <Loader2 size={11} className="animate-spin" /> : <ArrowRightLeft size={11} />}
                        <span>SWIPE LEFT</span>
                      </button>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleTestSwipe(container, 'RIGHT', 'SMART');
                        }}
                        disabled={isTestingSwipe || !deviceId}
                        className="py-1.5 px-2 bg-[#1f2833] hover:bg-[#2c394b] text-[#38bdf8] border border-[#38bdf8]/40 hover:border-[#38bdf8] font-mono font-bold rounded text-[10px] flex items-center justify-center gap-1 transition-all disabled:opacity-50"
                      >
                        {isTestingSwipe ? <Loader2 size={11} className="animate-spin" /> : <ArrowRightLeft size={11} />}
                        <span>SWIPE RIGHT</span>
                      </button>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleTestSwipe(container, 'LEFT', 'RAW');
                        }}
                        disabled={isTestingSwipe || !deviceId}
                        title="Bypass all resolvers and send raw physical ADB swipe command to device"
                        className="flex-1 py-1 px-2 bg-[#0b0c10] hover:bg-[#161a22] text-[#8a95a5] hover:text-white border border-[#303c4a] font-mono text-[9px] rounded flex items-center justify-center gap-1 transition-all disabled:opacity-50"
                      >
                        <Terminal size={10} className="text-[#66fcf1]" />
                        <span>RAW DEVICE SWIPE (L)</span>
                      </button>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleTestSwipe(container, 'RIGHT', 'RAW');
                        }}
                        disabled={isTestingSwipe || !deviceId}
                        title="Bypass all resolvers and send raw physical ADB swipe command to device"
                        className="flex-1 py-1 px-2 bg-[#0b0c10] hover:bg-[#161a22] text-[#8a95a5] hover:text-white border border-[#303c4a] font-mono text-[9px] rounded flex items-center justify-center gap-1 transition-all disabled:opacity-50"
                      >
                        <Terminal size={10} className="text-[#66fcf1]" />
                        <span>RAW DEVICE SWIPE (R)</span>
                      </button>
                    </div>

                    {/* Swipe Result Banner */}
                    {swipeDebugResult && swipeDebugResult.containerId === container.id && (
                      <div
                        className={`p-2.5 rounded-lg text-[10px] font-mono border animate-fade-in space-y-1.5 ${
                          swipeDebugResult.status === 'SWIPE_EFFECT_CONFIRMED'
                            ? 'bg-[#4ade80]/15 border-[#4ade80]/40 text-[#4ade80]'
                            : 'bg-yellow-500/15 border-yellow-500/40 text-yellow-300'
                        }`}
                      >
                        <div className="flex items-center justify-between font-bold">
                          <div className="flex items-center gap-1">
                            {swipeDebugResult.status === 'SWIPE_EFFECT_CONFIRMED' ? (
                              <Check size={13} />
                            ) : (
                              <AlertTriangle size={13} />
                            )}
                            <span>{swipeDebugResult.status} ({swipeDebugResult.direction})</span>
                          </div>
                          <span className="text-[9px] text-[#8a95a5] bg-black/40 px-1.5 py-0.5 rounded">
                            {swipeDebugResult.mode} • {swipeDebugResult.durationMs}ms
                          </span>
                        </div>

                        {/* Executed ADB command */}
                        <div className="bg-black/60 p-1.5 rounded border border-black/50 text-[9px] text-[#66fcf1] font-mono flex items-center gap-1">
                          <Terminal size={10} className="shrink-0 text-[#8a95a5]" />
                          <code className="truncate select-all">{swipeDebugResult.adbCommand}</code>
                        </div>

                        <p className="text-gray-200 text-[9px] leading-relaxed">{swipeDebugResult.reason}</p>

                        {/* Moving Children List with displacement */}
                        {swipeDebugResult.movingChildren.length > 0 && (
                          <div className="bg-black/40 p-1.5 rounded space-y-1">
                            <div className="text-[8px] text-[#8a95a5] font-bold">HAREKET EDEN ÖĞELER (FİZİKSEL YER DEĞİŞİMİ):</div>
                            {swipeDebugResult.movingChildren.map((item, idx) => (
                              <div key={idx} className="flex items-center justify-between text-[9px] text-white">
                                <span className="truncate max-w-[140px]">"{item.label}"</span>
                                <span className="text-[#38bdf8] font-mono">
                                  {item.beforeX} ➔ {item.afterX}px (Δ{item.deltaX > 0 ? '+' : ''}{item.deltaX}px)
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-1 text-[9px] bg-black/40 p-1 rounded">
                          <div>
                            <span className="text-[#8a95a5] block text-[8px]">Önceki Görünüm:</span>
                            <span className="text-white truncate block">{swipeDebugResult.beforeSample.slice(0, 2).join(', ') || 'Yok'}</span>
                          </div>
                          <div>
                            <span className="text-[#8a95a5] block text-[8px]">Sonraki Görünüm:</span>
                            <span className="text-white truncate block">{swipeDebugResult.afterSample.slice(0, 2).join(', ') || 'Yok'}</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="text-center py-8 text-[#8a95a5] text-xs">
              <Layers size={24} className="mx-auto mb-2 opacity-40" />
              <p>Ekranda kaydırılabilir (scrollable) alan tespit edilemedi.</p>
            </div>
          )
        ) : (
          /* STANDARD ELEMENT LIST VIEW */
          filteredElements.length > 0 ? (
            filteredElements.map((el) => {
              const isSelected = selectedElement?.id === el.id;
              return (
                <div
                  key={el.id}
                  onClick={() => onSelectElement(el)}
                  onMouseEnter={() => onHoverElement(el)}
                  onMouseLeave={() => onHoverElement(null)}
                  className={`p-2 rounded-lg border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#66fcf1]/15 border-[#66fcf1] text-white shadow-sm'
                      : 'bg-[#1f2833]/50 hover:bg-[#1f2833] border-[#303c4a]/60 text-gray-300'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span
                      className={`text-[9px] font-mono font-bold px-1.5 py-0.2 rounded ${
                        el.role === 'BUTTON'
                          ? 'bg-[#66fcf1]/20 text-[#66fcf1]'
                          : el.role === 'INPUT'
                          ? 'bg-[#34d399]/20 text-[#34d399]'
                          : el.role === 'TEXT'
                          ? 'bg-[#c084fc]/20 text-[#c084fc]'
                          : el.role === 'SCROLLCONTAINER'
                          ? 'bg-[#38bdf8]/20 text-[#38bdf8]'
                          : 'bg-gray-700 text-gray-300'
                      }`}
                    >
                      {el.role}
                    </span>
                    <div className="flex items-center gap-2">
                      {el.clickable && (
                        <span className="text-[9px] text-[#4ade80] flex items-center gap-0.5 font-mono">
                          <CheckCircle2 size={10} /> Tıklanabilir
                        </span>
                      )}
                      <span className="text-[9px] font-mono text-[#8a95a5]">
                        ({el.centerX},{el.centerY})
                      </span>
                    </div>
                  </div>

                  <div className="font-medium text-white truncate text-[11px]">
                    {el.text || el.contentDescription || el.resourceId || el.className.split('.').pop()}
                  </div>

                  {el.resourceId && (
                    <div className="text-[10px] font-mono text-[#8a95a5] truncate mt-0.5">
                      #{el.resourceId.split('/').pop()}
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <div className="text-center py-8 text-[#8a95a5] text-xs">
              <Layers size={24} className="mx-auto mb-2 opacity-40" />
              <p>Gösterilecek öğe bulunamadı.</p>
            </div>
          )
        )}
      </div>
    </div>
  );
};
