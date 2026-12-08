import React, { useState, useEffect, useCallback } from 'react';
import {
  Smartphone,
  ShieldCheck,
  ShieldAlert,
  Layers,
  Keyboard,
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { UniversalAndroidDriverService } from '../services/device/universalAndroidDriver';
import { Device, DeviceCapabilities, DeviceReadinessReport } from '../types/device';

interface CompatibilityDiagnosticPanelProps {
  selectedDevice: Device | null;
  targetPackage?: string;
  onRefreshDevices?: () => void;
  className?: string;
}

export const CompatibilityDiagnosticPanel: React.FC<CompatibilityDiagnosticPanelProps> = ({
  selectedDevice,
  targetPackage,
  onRefreshDevices,
  className = '',
}) => {

  const [capabilities, setCapabilities] = useState<DeviceCapabilities | null>(null);
  const [readiness, setReadiness] = useState<DeviceReadinessReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [keyboardLoading, setKeyboardLoading] = useState(false);
  const [keyboardFeedback, setKeyboardFeedback] = useState<string | null>(null);

  const runDiagnostics = useCallback(async () => {
    if (!selectedDevice?.id) return;
    setLoading(true);
    setKeyboardFeedback(null);
    try {
      const [caps, report] = await Promise.all([
        UniversalAndroidDriverService.getDeviceCapabilities(selectedDevice.id),
        UniversalAndroidDriverService.verifyDeviceReadiness(selectedDevice.id, targetPackage),
      ]);
      setCapabilities(caps);
      setReadiness(report);
    } catch (err: any) {
      console.error('Diagnostic error:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedDevice?.id, targetPackage]);

  useEffect(() => {
    if (selectedDevice?.id) {
      runDiagnostics();
    } else {
      setCapabilities(null);
      setReadiness(null);
    }
  }, [selectedDevice?.id, runDiagnostics]);

  const handleHideKeyboard = async () => {
    if (!selectedDevice?.id) return;
    setKeyboardLoading(true);
    setKeyboardFeedback(null);
    try {
      const res = await UniversalAndroidDriverService.hideKeyboard(selectedDevice.id);
      setKeyboardFeedback(res.message);
      // Refresh capabilities to update keyboardOpen flag
      const updated = await UniversalAndroidDriverService.getDeviceCapabilities(selectedDevice.id);
      setCapabilities(updated);
    } catch (err: any) {
      setKeyboardFeedback(`Hata: ${err?.message || err}`);
    } finally {
      setKeyboardLoading(false);
    }
  };

  if (!selectedDevice) {
    return (
      <div className={`bg-slate-900 border border-slate-800 rounded-xl p-6 text-center text-slate-400 ${className}`}>
        <Smartphone className="w-10 h-10 mx-auto mb-3 text-slate-600 animate-pulse" />
        <h4 className="text-sm font-medium text-slate-300">Cihaz Seçilmedi</h4>
        <p className="text-xs text-slate-500 mt-1">
          Donanım uyumluluğu ve denetim katmanlarını görüntülemek için bağlı bir Android cihaz seçin.
        </p>
      </div>
    );
  }

  const selectedMethod = capabilities?.selectedInspectionMethod || readiness?.selectedInspectionMethod || 'SNAPSHOT_HELPER';

  const getMethodBadge = (method: string) => {
    switch (method) {
      case 'SNAPSHOT_HELPER':
        return {
          label: 'Katman 1: Snapshot Helper',
          desc: 'Yüksek hızlı yerleşik erişilebilirlik snapshot servisi',
          color: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
        };
      case 'UIAUTOMATOR_XML':
        return {
          label: 'Katman 2: Yerel UIAutomator XML',
          desc: 'Evrensel ADB yerel XML hiyerarşi denetimi (APK gerektirmez)',
          color: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
        };
      case 'VISUAL_FALLBACK':
        return {
          label: 'Katman 3: Görsel Destekli Fallback',
          desc: 'Multimodal ekran görüntüsü ve görsel hedefleme',
          color: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
        };
      default:
        return {
          label: 'Denetim Yöntemi Yok',
          desc: 'Cihazda denetim yöntemi başlatılamadı',
          color: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
        };
    }
  };

  const methodBadge = getMethodBadge(selectedMethod);

  return (
    <div className={`bg-slate-900/90 border border-slate-800 rounded-xl p-5 shadow-xl text-slate-200 ${className}`}>
      {/* Top Header */}
      <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-blue-500/10 border border-blue-500/20 rounded-lg text-blue-400">
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-slate-100 text-sm">
                {capabilities?.manufacturer || 'Android'} {capabilities?.model || selectedDevice.model || selectedDevice.id}
              </h3>
              <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-medium bg-slate-800 text-slate-400 border border-slate-700">
                {selectedDevice.id}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {capabilities?.androidVersion || selectedDevice.androidVersion}
              {capabilities?.sdkVersion ? ` (SDK ${capabilities.sdkVersion})` : ''} • {capabilities?.screenWidth || selectedDevice.screenWidth}x{capabilities?.screenHeight || selectedDevice.screenHeight} px • {capabilities?.densityDpi || 440} DPI
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onRefreshDevices && (
            <button
              onClick={onRefreshDevices}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg border border-slate-700 transition-colors"
              title="Cihaz listesini tazele"
            >
              Listeyi Yenile
            </button>
          )}
          <button
            onClick={runDiagnostics}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors disabled:opacity-50 shadow-sm"
            title="Cihaz yeteneklerini ve hazırlığını yeniden doğrula"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Tanılanıyor...' : 'Yeniden Tanıla'}
          </button>
        </div>
      </div>


      {/* Active Layer Strategy Banner */}
      <div className={`p-3 rounded-lg border mb-4 flex items-start justify-between gap-3 ${methodBadge.color}`}>
        <div className="flex items-start gap-2.5">
          <Layers className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wide">Aktif Denetim Stratejisi:</span>
              <span className="text-xs font-semibold">{methodBadge.label}</span>
            </div>
            <p className="text-[11px] opacity-90 mt-0.5">{methodBadge.desc}</p>
          </div>
        </div>
        {readiness && (
          <span
            className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded-full border ${
              readiness.ready
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
            }`}
          >
            {readiness.ready ? 'Koşuma Hazır' : 'Engellendi (Blocked)'}
          </span>
        )}
      </div>

      {/* Pre-flight Readiness Checklist (Requirement 3) */}
      <div className="mb-4">
        <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
          Ön Koşum Hazırlık Doğrulaması (Pre-Flight Checks)
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {(readiness?.checks || []).map((check) => (
            <div
              key={check.id}
              className="p-2.5 bg-slate-800/60 border border-slate-700/60 rounded-lg flex items-start gap-2.5"
            >
              {check.status === 'PASS' && <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0 mt-0.5" />}
              {check.status === 'WARNING' && <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />}
              {check.status === 'FAIL' && <XCircle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />}
              {check.status === 'SKIPPED' && <Info className="w-4 h-4 text-slate-400 flex-shrink-0 mt-0.5" />}
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-medium text-slate-200 truncate">{check.name}</span>
                  <span
                    className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${
                      check.status === 'PASS'
                        ? 'bg-emerald-500/10 text-emerald-400'
                        : check.status === 'WARNING'
                        ? 'bg-amber-500/10 text-amber-400'
                        : 'bg-rose-500/10 text-rose-400'
                    }`}
                  >
                    {check.status}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{check.message}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Blockers & OEM Remediation Guidance (Requirement 8) */}
      {capabilities?.blockers && capabilities.blockers.length > 0 && (
        <div className="mb-4 space-y-2">
          {capabilities.blockers.map((b, idx) => (
            <div
              key={idx}
              className={`p-3 rounded-lg border ${
                b.severity === 'BLOCKER'
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <ShieldAlert className="w-4 h-4 flex-shrink-0" />
                <span className="text-xs font-bold uppercase tracking-wide">
                  [{b.severity}] {b.title}
                </span>
              </div>
              <p className="text-xs text-slate-300 mb-1.5">{b.description}</p>
              <div className="text-[11px] font-mono p-2 bg-slate-950/70 rounded border border-slate-800 text-slate-200">
                💡 <span className="text-amber-300 font-semibold">Çözüm Yolu:</span> {b.remediation}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Keyboard & Hardware Controls */}
      <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Keyboard className="w-4 h-4 text-slate-400" />
            <span>Klavye:</span>
            <span
              className={`font-semibold px-2 py-0.5 rounded text-[11px] ${
                capabilities?.keyboardOpen
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {capabilities?.keyboardOpen ? 'AÇIK (Visible)' : 'KAPALI'}
            </span>
            {capabilities?.activeIme && (
              <span className="text-[10px] text-slate-500 truncate max-w-[150px]" title={capabilities.activeIme}>
                ({capabilities.activeIme.split('/').pop()})
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleHideKeyboard}
            disabled={keyboardLoading}
            className="flex items-center gap-1 px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded border border-slate-700 transition-colors disabled:opacity-50"
          >
            <Keyboard className="w-3.5 h-3.5" />
            {keyboardLoading ? 'Kapatılıyor...' : 'Klavyeyi Kapat (Hide)'}
          </button>
        </div>
      </div>

      {keyboardFeedback && (
        <div className="mt-2 text-[11px] px-2.5 py-1 bg-slate-800/80 rounded border border-slate-700 text-slate-300">
          ℹ {keyboardFeedback}
        </div>
      )}
    </div>
  );
};
