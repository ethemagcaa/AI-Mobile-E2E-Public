import React, { useState, useRef } from 'react';
import {
  ChevronRight,
  Upload,
  Search,
  FileSpreadsheet,
  AlertCircle,
  Sparkles,
  FolderOpen,
  CheckCircle2,
  Key,
  ShieldCheck,
  Eye,
  EyeOff,
  Lock,
  Play,
  ExternalLink,
  Globe,
} from 'lucide-react';
import { Device } from '../types/device';
import {
  WorkbookMetadata,
  SheetClassificationConfig,
  NormalizedTestPlan,
  SheetType,
  AuthMode,
  RunAuthConfig,
} from '../types/excel';
import { ExcelService } from '../services/excelService';
import { DeepLinkExcelService } from '../services/deepLinkExcelService';
import { TestSuiteSelector } from '../components/ExcelImport/TestSuiteSelector';
import { TestDataSourceCard } from '../components/ExcelImport/TestDataSourceCard';
import { RealTestCasePreview } from '../components/ExcelImport/RealTestCasePreview';
import { DeepLinkPlanPreview } from '../components/ExcelImport/DeepLinkPlanPreview';
import { AdvancedExcelSettings } from '../components/ExcelImport/AdvancedExcelSettings';
import { SessionStorageManager } from '../services/sessionStorageManager';

interface NewTestViewProps {
  onBack: () => void;
  onStartAnalysis: (plan?: NormalizedTestPlan, selectedSuites?: string[]) => void;
  devices: Device[];
  selectedDevice: Device | null;
  onSelectDevice: (device: Device) => void;
}

export const NewTestView: React.FC<NewTestViewProps> = ({
  onBack,
  onStartAnalysis,
  devices,
  selectedDevice,
  onSelectDevice,
}) => {
  // Excel State
  const [testType, setTestType] = useState<'SCENARIO' | 'DEEP_LINK'>('SCENARIO');
  const [targetPackage, setTargetPackage] = useState<string>('com.example.demoshop');
  const [workbookMeta, setWorkbookMeta] = useState<WorkbookMetadata | null>(null);
  const [classifications, setClassifications] = useState<Record<string, SheetClassificationConfig>>({});
  const [selectedSuiteNames, setSelectedSuiteNames] = useState<string[]>([]);
  const [selectedSheetForAdvancedMapping, setSelectedSheetForAdvancedMapping] = useState<string>('');
  const [normalizedPlan, setNormalizedPlan] = useState<NormalizedTestPlan | null>(null);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  // Pre-Run Auth Credentials State (V0.5.1)
  const [authMode, setAuthMode] = useState<AuthMode>('AUTO_DETECT');
  const [authOtp, setAuthOtp] = useState<string>('');
  const [authFastLoginCode, setAuthFastLoginCode] = useState<string>('');
  const [authPassword, setAuthPassword] = useState<string>('');
  const [authPin, setAuthPin] = useState<string>('');
  const [showAuthSecrets, setShowAuthSecrets] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Process loaded workbook (Reset previous state completely)
  const handleProcessWorkbook = async (meta: WorkbookMetadata) => {
    // Clear any previous run state to guarantee complete run isolation (Requirement #1 & #30)
    try {
      sessionStorage.removeItem('ai_test_studio_session');
      sessionStorage.removeItem('ai_test_studio_plan');
      sessionStorage.removeItem('ai_test_studio_selected_suites');
      SessionStorageManager.clearSession().catch(() => {});
    } catch {
      // Ignore sessionStorage issues
    }

    setAuthMode('AUTO_DETECT');
    setAuthOtp('');
    setAuthFastLoginCode('');
    setAuthPassword('');
    setAuthPin('');
    setShowAuthSecrets(false);

    setWorkbookMeta(meta);
    setParseError(null);

    const isDeepLink = meta.sheets.some((s) => DeepLinkExcelService.isCorporateDeepLinkSheet(s));
    const effectiveType = isDeepLink ? 'DEEP_LINK' : testType;
    if (isDeepLink) {
      setTestType('DEEP_LINK');
    }

    const initialConfigs: Record<string, SheetClassificationConfig> = {};
    const initialSelectedSuites: string[] = [];

    for (const sheet of meta.sheets) {
      const suggested = ExcelService.suggestInitialClassification(sheet);
      initialConfigs[sheet.name] = suggested;

      if (suggested.classification === 'TEST_CASES') {
        initialSelectedSuites.push(sheet.name);
      }
    }

    setClassifications(initialConfigs);
    setSelectedSuiteNames(initialSelectedSuites);

    const firstCaseSheet = meta.sheets.find((s) => initialConfigs[s.name]?.classification === 'TEST_CASES');
    setSelectedSheetForAdvancedMapping(firstCaseSheet ? firstCaseSheet.name : meta.sheets[0]?.name || '');

    // Normalize using effective mode
    await triggerNormalization(meta, initialConfigs, effectiveType);
  };

  // Normalization execution
  const triggerNormalization = async (
    meta: WorkbookMetadata = workbookMeta!,
    configs: Record<string, SheetClassificationConfig> = classifications,
    effectiveTestType: 'SCENARIO' | 'DEEP_LINK' = testType
  ) => {
    if (!meta) return;

    try {
      setParseError(null);

      if (effectiveTestType === 'DEEP_LINK') {
        const dlPlan = DeepLinkExcelService.buildNormalizedPlan(meta, targetPackage);
        dlPlan.testType = 'DEEP_LINK';
        dlPlan.isDeepLinkPlan = true;
        dlPlan.originalWorkbookPath = meta.filePath;
        dlPlan.originalWorkbookBytes = meta.rawBytes;
        setNormalizedPlan(dlPlan);
        return;
      }

      const requestConfigs = Object.values(configs);
      const plan = await ExcelService.normalizeWorkbook({
        fileName: meta.fileName,
        sheets: requestConfigs,
        rawSheets: meta.sheets,
      });

      // Sync classifications with backend auto-bound suites
      if (plan.suites.length > 0) {
        let hasChanges = false;
        const updatedConfigs = { ...configs };

        for (const suite of plan.suites) {
          if (suite.dataBinding && suite.dataBinding.status === 'AUTO_BOUND' && !updatedConfigs[suite.sourceSheet]?.testDataBinding) {
            const boundKey = suite.dataBinding.profile || suite.dataBinding.recordId;
            if (boundKey) {
              updatedConfigs[suite.sourceSheet] = {
                ...updatedConfigs[suite.sourceSheet],
                testDataBinding: boundKey,
              };
              hasChanges = true;
            }
          }
        }

        if (hasChanges) {
          setClassifications(updatedConfigs);
        }
      }

      if (plan.validation.errors.length > 0) {
        setParseError(plan.validation.errors.join(' • '));
      } else {
        setParseError(null);
      }

      if (meta.rawBytes) {
        plan.originalWorkbookBytes = meta.rawBytes;
      }
      if (meta.filePath) {
        plan.originalWorkbookPath = meta.filePath;
      }

      setNormalizedPlan(plan);
    } catch (err: any) {
      console.error('Normalizasyon hatası:', err);
      setParseError(err.message || String(err));
    }
  };

  // File Upload Handlers
  const handleSelectFileNative = async () => {
    try {
      setIsLoadingFile(true);
      setParseError(null);
      const pickedPath = await ExcelService.pickExcelFile();
      if (pickedPath) {
        const meta = await ExcelService.parseExcelFile(pickedPath);
        await handleProcessWorkbook(meta);
        return;
      }
    } catch (err: any) {
      console.warn('Native picker hatası, tarayıcı dosya seçicisine dönülüyor:', err);
    } finally {
      setIsLoadingFile(false);
    }
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsLoadingFile(true);
      setParseError(null);

      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      const meta = await ExcelService.parseExcelBytes(file.name, bytes);
      meta.rawBytes = bytes;
      if ((file as any).path) {
        meta.filePath = (file as any).path;
      } else if (!meta.filePath) {
        meta.filePath = file.name;
      }
      await handleProcessWorkbook(meta);
    } catch (err: any) {
      console.error('Excel okuma hatası:', err);
      setParseError(err.message || 'Excel dosyası işlenirken hata oluştu.');
    } finally {
      setIsLoadingFile(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;

    try {
      setIsLoadingFile(true);
      setParseError(null);

      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      const meta = await ExcelService.parseExcelBytes(file.name, bytes);
      meta.rawBytes = bytes;
      if ((file as any).path) {
        meta.filePath = (file as any).path;
      } else if (!meta.filePath) {
        meta.filePath = file.name;
      }
      await handleProcessWorkbook(meta);
    } catch (err: any) {
      console.error('Excel okuma hatası:', err);
      setParseError(err.message || 'Excel dosyası işlenirken hata oluştu.');
    } finally {
      setIsLoadingFile(false);
    }
  };

  const handleLoadSample = async (sampleName: 'DemoRegression.xlsx' | 'CustomFormat.xlsx') => {
    try {
      setIsLoadingFile(true);
      setParseError(null);

      const meta = await ExcelService.parseExcelFile(`sample_workbooks/${sampleName}`);
      await handleProcessWorkbook(meta);
    } catch (err: any) {
      console.error('Örnek dosya yükleme hatası:', err);
      setParseError(`'${sampleName}' yüklenemedi: ${err.message || err}.`);
    } finally {
      setIsLoadingFile(false);
    }
  };

  // Suite Multi-Selection Handlers
  const handleToggleSuite = (sheetName: string) => {
    setSelectedSuiteNames((prev) =>
      prev.includes(sheetName) ? prev.filter((s) => s !== sheetName) : [...prev, sheetName]
    );
  };

  const handleToggleAllSuites = (selectAll: boolean) => {
    if (selectAll) {
      const allTestCaseSheets = workbookMeta?.sheets
        .filter((s) => (classifications[s.name]?.classification || 'TEST_CASES') === 'TEST_CASES')
        .map((s) => s.name) || [];
      setSelectedSuiteNames(allTestCaseSheets);
    } else {
      setSelectedSuiteNames([]);
    }
  };

  // Suite Test Data Binding Handler
  const handleUpdateSuiteDataBinding = async (suiteSourceSheet: string, dataKey?: string) => {
    const currentConfig = classifications[suiteSourceSheet];
    if (!currentConfig) return;

    const updatedConfigs = {
      ...classifications,
      [suiteSourceSheet]: {
        ...currentConfig,
        testDataBinding: dataKey,
      },
    };

    setClassifications(updatedConfigs);

    // Update local state and trigger normalization
    if (normalizedPlan) {
      const updatedSuites = normalizedPlan.suites.map((s) =>
        s.sourceSheet === suiteSourceSheet ? { ...s, testDataBinding: dataKey } : s
      );
      setNormalizedPlan({ ...normalizedPlan, suites: updatedSuites });
    }

    await triggerNormalization(workbookMeta!, updatedConfigs);
  };

  // Advanced Settings Handlers
  const handleClassificationChange = async (sheetName: string, classification: SheetType) => {
    const current = classifications[sheetName] || {
      sheetName,
      classification,
      columnMapping: {},
    };

    const updatedConfigs = {
      ...classifications,
      [sheetName]: {
        ...current,
        classification,
      },
    };

    // If marked as TEST_CASES, add to selected suites if not present
    if (classification === 'TEST_CASES' && !selectedSuiteNames.includes(sheetName)) {
      setSelectedSuiteNames((prev) => [...prev, sheetName]);
    } else if (classification !== 'TEST_CASES') {
      setSelectedSuiteNames((prev) => prev.filter((s) => s !== sheetName));
    }

    setClassifications(updatedConfigs);
    setSelectedSheetForAdvancedMapping(sheetName);
    await triggerNormalization(workbookMeta!, updatedConfigs);
  };

  const handleUpdateMapping = async (concept: string, excelCol: string) => {
    if (!selectedSheetForAdvancedMapping) return;

    const currentConfig = classifications[selectedSheetForAdvancedMapping];
    if (!currentConfig) return;

    const updatedMapping = { ...currentConfig.columnMapping };
    if (!excelCol) {
      delete updatedMapping[concept];
    } else {
      updatedMapping[concept] = excelCol;
    }

    const updatedConfigs = {
      ...classifications,
      [selectedSheetForAdvancedMapping]: {
        ...currentConfig,
        columnMapping: updatedMapping,
      },
    };

    setClassifications(updatedConfigs);
    await triggerNormalization(workbookMeta!, updatedConfigs);
  };

  const handleAutoSuggestForSheet = async () => {
    const sheet = workbookMeta?.sheets.find((s) => s.name === selectedSheetForAdvancedMapping);
    if (!sheet) return;

    const suggested = ExcelService.suggestInitialClassification(sheet);
    const updatedConfigs = {
      ...classifications,
      [selectedSheetForAdvancedMapping]: {
        ...classifications[selectedSheetForAdvancedMapping],
        columnMapping: suggested.columnMapping,
      },
    };

    setClassifications(updatedConfigs);
    await triggerNormalization(workbookMeta!, updatedConfigs);
  };

  const testDataSheets = workbookMeta?.sheets.filter(
    (s) => classifications[s.name]?.classification === 'TEST_DATA'
  );

  const handlePrepareTestPlan = () => {
    if (testType === 'DEEP_LINK' && workbookMeta) {
      const dlPlan = DeepLinkExcelService.buildNormalizedPlan(workbookMeta, targetPackage);
      dlPlan.testType = 'DEEP_LINK';
      dlPlan.isDeepLinkPlan = true;
      dlPlan.originalWorkbookPath = workbookMeta.filePath;
      dlPlan.originalWorkbookBytes = workbookMeta.rawBytes;
      setNormalizedPlan(dlPlan);
      const activeSheets = selectedSuiteNames.length > 0 ? selectedSuiteNames : dlPlan.suites.map((s) => s.name);
      onStartAnalysis(dlPlan, activeSheets);
      return;
    }

    if (!normalizedPlan) return;

    const computedAuthConfig: RunAuthConfig = {
      mode: authMode,
      otp: authOtp.trim() || undefined,
      fastLoginCode: authFastLoginCode.trim() || undefined,
      password: (authPassword.trim() || authPin.trim()) || undefined,
      pin: (authPin.trim() || authPassword.trim()) || undefined,
      ready:
        authMode === 'NO_AUTH' ||
        authMode === 'AUTO_DETECT' ||
        !!(authOtp.trim() || authFastLoginCode.trim() || authPassword.trim() || authPin.trim()),
    };

    const planWithAuth: NormalizedTestPlan = {
      ...normalizedPlan,
      authConfig: computedAuthConfig,
    };

    setNormalizedPlan(planWithAuth);
    onStartAnalysis(planWithAuth, selectedSuiteNames);
  };

  return (
    <div className="p-8 max-w-5xl mx-auto animate-fade-in select-none space-y-7">
      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-xs font-mono">
        <span className="text-[#8a95a5] cursor-pointer hover:text-white" onClick={onBack}>
          Studio
        </span>
        <ChevronRight size={13} className="text-[#8a95a5]" />
        <span className="text-[#66fcf1]">Yeni Test Planla (Excel Importer)</span>
      </div>

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Test Planı & Regresyon Paketi</h1>
          <p className="text-xs text-[#8a95a5] mt-1">
            Excel (.xlsx) dosyanızı yükleyin, test gruplarını seçin ve doğrulanmış senaryoları inceleyin.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleLoadSample('DemoRegression.xlsx')}
            className="px-3 py-1.5 bg-[#1f2833] hover:bg-[#303c4a] border border-[#303c4a] rounded-lg text-xs font-mono text-[#66fcf1] transition-all flex items-center gap-1.5"
          >
            <Sparkles size={13} />
            <span>DemoRegression.xlsx</span>
          </button>
          <button
            type="button"
            onClick={() => handleLoadSample('CustomFormat.xlsx')}
            className="px-3 py-1.5 bg-[#1f2833] hover:bg-[#303c4a] border border-[#303c4a] rounded-lg text-xs font-mono text-amber-300 transition-all flex items-center gap-1.5"
          >
            <Sparkles size={13} />
            <span>CustomFormat.xlsx</span>
          </button>
        </div>
      </div>

      {/* Top-Level Test Mode Selector (Unified Test Workspace) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border dark:border-[#303c4a] border-slate-300 dark:bg-[#161a22] bg-white">
        <div className="flex items-center gap-3">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Test Modu:</span>
          <div className="flex items-center gap-1.5 p-1 rounded-xl dark:bg-[#0b0c10] bg-slate-100 border dark:border-[#303c4a] border-slate-300">
            <button
              type="button"
              onClick={() => {
                setTestType('SCENARIO');
                if (workbookMeta) triggerNormalization(workbookMeta, classifications, 'SCENARIO');
              }}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                testType === 'SCENARIO'
                  ? 'bg-gradient-to-r from-teal-500 to-cyan-500 text-slate-900 shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Play size={13} />
              Senaryo Testi (E2E)
            </button>
            <button
              type="button"
              onClick={() => {
                setTestType('DEEP_LINK');
                if (workbookMeta) triggerNormalization(workbookMeta, classifications, 'DEEP_LINK');
              }}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                testType === 'DEEP_LINK'
                  ? 'bg-gradient-to-r from-teal-500 to-cyan-500 text-slate-900 shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ExternalLink size={13} />
              Deep Link / App Link
            </button>
          </div>
        </div>

        {testType === 'DEEP_LINK' && (
          <div className="flex items-center gap-2 text-xs">
            <Globe size={14} className="text-teal-400" />
            <span className="text-slate-400 font-semibold">Hedef Paket:</span>
            <input
              type="text"
              value={targetPackage}
              onChange={(e) => setTargetPackage(e.target.value)}
              placeholder="com.example.demoshop"
              className="px-3 py-1.5 rounded-lg border dark:border-[#303c4a] border-slate-300 dark:bg-[#0b0c10] bg-white font-mono text-xs focus:ring-1 focus:ring-teal-400 focus:outline-none"
            />
          </div>
        )}
      </div>

      {parseError && (
        <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300 flex items-center gap-3">
          <AlertCircle size={18} className="text-red-400 shrink-0" />
          <span>{parseError}</span>
        </div>
      )}

      {/* 1. File Upload / Status Card */}
      <div className="bg-[#1f2833] p-5 rounded-xl border border-[#303c4a]">
        {!workbookMeta ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
            onClick={handleSelectFileNative}
            className="border-2 border-dashed border-[#303c4a] rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer hover:border-[#66fcf1] transition-all bg-[#0b0c10]/50 group"
          >
            <Upload size={32} className="text-[#8a95a5] group-hover:text-[#66fcf1] mb-3 transition-colors" />
            <p className="text-white font-semibold text-sm mb-1">
              {isLoadingFile ? 'Excel Dosyası Ayrıştırılıyor...' : 'Excel Regresyon Dosyasını Seçin veya Sürükleyin'}
            </p>
            <p className="text-xs text-[#8a95a5] font-mono">
              100% Yerel Calamine Motoru • Windows dosya seçici ile doğrudan bağlanır
            </p>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-bold shrink-0">
                <FileSpreadsheet size={20} />
              </div>
              <div>
                <div className="font-bold text-sm text-white flex items-center gap-2">
                  <span>{workbookMeta.fileName}</span>
                  <span className="text-xs text-emerald-400 font-normal font-mono flex items-center gap-1">
                    <CheckCircle2 size={13} />
                    <span>{workbookMeta.sheets.length} sheet okundu</span>
                  </span>
                </div>
                <div className="text-[11px] font-mono text-[#8a95a5] mt-0.5 truncate max-w-lg">
                  {workbookMeta.filePath ? (
                    <span className="text-cyan-400/90 font-mono">Yol: {workbookMeta.filePath}</span>
                  ) : (
                    `${(workbookMeta.fileSizeBytes / 1024).toFixed(1)} KB • Sütunlar otomatik eşleştirildi`
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSelectFileNative}
              className="px-3.5 py-1.5 bg-[#0b0c10] hover:bg-[#303c4a] border border-[#303c4a] rounded-lg text-xs font-medium text-gray-200 flex items-center gap-1.5 transition-colors self-start sm:self-auto"
            >
              <FolderOpen size={13} />
              <span>Farklı Dosya Seç</span>
            </button>
          </div>
        )}
      </div>

      {workbookMeta && (
        <>
          {/* 2. Separate Test Data Source (Only in Scenario Mode) */}
          {testType === 'SCENARIO' && normalizedPlan && normalizedPlan.testData.length > 0 && (
            <TestDataSourceCard
              testData={normalizedPlan.testData}
              sourceSheetName={testDataSheets?.[0]?.name}
            />
          )}

          {/* 3. Unified Test Suite Multi-Selector */}
          <TestSuiteSelector
            rawSheets={workbookMeta.sheets}
            classifications={classifications}
            selectedSuiteNames={selectedSuiteNames}
            onToggleSuite={handleToggleSuite}
            onToggleAll={handleToggleAllSuites}
          />

          {/* 4. Dedicated Mode-Aware Preview: DeepLinkPlanPreview vs RealTestCasePreview */}
          {normalizedPlan && (
            testType === 'DEEP_LINK' || normalizedPlan.isDeepLinkPlan ? (
              <DeepLinkPlanPreview
                suites={normalizedPlan.suites}
                selectedSuiteNames={selectedSuiteNames}
                selectedDevice={selectedDevice}
                targetPackage={targetPackage}
                onCaseUpdate={(updatedCase) => {
                  setNormalizedPlan((prev) => {
                    if (!prev) return null;
                    const newSuites = prev.suites.map((s) => ({
                      ...s,
                      cases: s.cases.map((c) => (c.id === updatedCase.id ? updatedCase : c)),
                    }));
                    return { ...prev, suites: newSuites };
                  });
                }}
              />
            ) : (
              <RealTestCasePreview
                suites={normalizedPlan.suites}
                selectedSuiteNames={selectedSuiteNames}
                testData={normalizedPlan.testData}
                onUpdateSuiteDataBinding={handleUpdateSuiteDataBinding}
                compiledPlan={normalizedPlan.compiledPlan}
                onPlanChange={(plan) => setNormalizedPlan((prev) => (prev ? { ...prev, compiledPlan: plan } : null))}
              />
            )
          )}

          {/* 5. Advanced Excel Settings (Collapsible - Only in Scenario Mode) */}
          {testType === 'SCENARIO' && (
            <AdvancedExcelSettings
              rawSheets={workbookMeta.sheets}
              classifications={classifications}
              selectedSheetName={selectedSheetForAdvancedMapping}
              testData={normalizedPlan?.testData || []}
              onClassificationChange={handleClassificationChange}
              onSelectSheetForMapping={(name) => setSelectedSheetForAdvancedMapping(name)}
              onUpdateMapping={handleUpdateMapping}
              onUpdateDataBinding={(key) => handleUpdateSuiteDataBinding(selectedSheetForAdvancedMapping, key)}
              onAutoSuggest={handleAutoSuggestForSheet}
            />
          )}

          {/* 6. Pre-Run Authentication Section (KOŞUM KİMLİK DOĞRULAMA) */}
          <div className="bg-[#1f2833] p-5 rounded-xl border border-[#303c4a] space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Key size={16} className="text-amber-400" />
                <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                  Koşum Kimlik Doğrulama (Pre-Run Auth)
                </h3>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#0b0c10] text-[#8a95a5] border border-[#303c4a]">
                Test Öncesi Yetkilendirme
              </span>
            </div>

            <p className="text-xs text-[#8a95a5]">
              Uygulama açılışında login veya oturum kontrolü gerektiğinde kullanılacak doğrulama yöntemini seçin.
            </p>

            {/* Auth Mode Radio Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {[
                {
                  id: 'AUTO_DETECT',
                  title: 'Otomatik Tespit (Önerilen)',
                  desc: 'Ekrana göre akıllı login veya oturum devamı',
                },
                {
                  id: 'OTP',
                  title: 'OTP / Hızlı Giriş Kodu',
                  desc: 'Tek seferlik şifre / SMS kodu ile',
                },
                {
                  id: 'FAST_LOGIN',
                  title: 'Hızlı Giriş (FastLogin)',
                  desc: 'Tek Tıkla Giriş / Onay Kodu',
                },
                {
                  id: 'PASSWORD',
                  title: 'Şifre / PIN ile Giriş',
                  desc: 'Sabit PIN veya parola ile',
                },
                {
                  id: 'NO_AUTH',
                  title: 'Oturum Açma Gerekmiyor',
                  desc: 'Zaten giriş yapılmış veya açık senaryo',
                },
              ].map((mode) => (
                <div
                  key={mode.id}
                  onClick={() => setAuthMode(mode.id as AuthMode)}
                  className={`p-3 rounded-lg border cursor-pointer transition-all ${
                    authMode === mode.id
                      ? 'bg-[#0b0c10] border-[#66fcf1] text-white shadow-sm'
                      : 'bg-[#0b0c10]/50 border-[#303c4a] text-[#8a95a5] hover:border-[#8a95a5]'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className={`text-xs font-semibold ${authMode === mode.id ? 'text-[#66fcf1]' : 'text-gray-200'}`}>
                      {mode.title}
                    </span>
                    <input
                      type="radio"
                      name="authMode"
                      checked={authMode === mode.id}
                      onChange={() => setAuthMode(mode.id as AuthMode)}
                      className="accent-[#66fcf1]"
                    />
                  </div>
                  <div className="text-[11px] leading-tight text-[#8a95a5]">
                    {mode.desc}
                  </div>
                </div>
              ))}
            </div>

            {/* Credential Inputs depending on Auth Mode or Optional Overrides */}
            {authMode !== 'NO_AUTH' && (
              <div className="p-3.5 bg-[#0b0c10] rounded-lg border border-[#303c4a] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono text-gray-300 font-semibold flex items-center gap-1.5">
                    <Lock size={12} className="text-[#66fcf1]" />
                    <span>Kimlik Değerleri (Opsiyonel / Önceden Tanımlı)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAuthSecrets(!showAuthSecrets)}
                    className="text-[11px] text-[#8a95a5] hover:text-white flex items-center gap-1 font-mono"
                  >
                    {showAuthSecrets ? <EyeOff size={12} /> : <Eye size={12} />}
                    <span>{showAuthSecrets ? 'Gizle' : 'Göster'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(authMode === 'PASSWORD' || authMode === 'AUTO_DETECT') && (
                    <div>
                      <label className="text-[10px] font-mono text-[#8a95a5] block mb-1">PIN / Şifre</label>
                      <input
                        type={showAuthSecrets ? 'text' : 'password'}
                        value={authPin}
                        onChange={(e) => {
                          setAuthPin(e.target.value);
                          setAuthPassword(e.target.value);
                        }}
                        placeholder="Örn: 1234 / Şifre"
                        className="w-full bg-[#1f2833] border border-[#303c4a] rounded px-2.5 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-[#66fcf1]"
                      />
                    </div>
                  )}

                  {(authMode === 'OTP' || authMode === 'FAST_LOGIN' || authMode === 'AUTO_DETECT') && (
                    <div>
                      <label className="text-[10px] font-mono text-[#8a95a5] block mb-1">OTP / Hızlı Giriş Kodu</label>
                      <input
                        type={showAuthSecrets ? 'text' : 'password'}
                        value={authOtp || authFastLoginCode}
                        onChange={(e) => {
                          setAuthOtp(e.target.value);
                          setAuthFastLoginCode(e.target.value);
                        }}
                        placeholder="Örn: 6 haneli kod"
                        className="w-full bg-[#1f2833] border border-[#303c4a] rounded px-2.5 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-[#66fcf1]"
                      />
                    </div>
                  )}
                </div>

                <div className="text-[10px] text-[#8a95a5] font-mono flex items-center gap-1">
                  <ShieldCheck size={12} className="text-emerald-400 shrink-0" />
                  <span>
                    Şifre ve OTP değerleri maskelenerek korunur; test koşumunda kullanıcıdan tekrar bilgi istenmez.
                  </span>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* 7. Target Device & Execution Action */}
      <div className="bg-[#1f2833] p-5 rounded-xl border border-[#303c4a] space-y-3">
        <h3 className="text-xs font-bold text-white uppercase tracking-wider">
          Hedef Test Cihazı
        </h3>

        {devices.length > 0 ? (
          <select
            value={selectedDevice?.id || ''}
            onChange={(e) => {
              const found = devices.find((d) => d.id === e.target.value);
              if (found) onSelectDevice(found);
            }}
            className="w-full bg-[#0b0c10] border border-[#303c4a] rounded-lg p-3 text-white text-xs font-mono focus:outline-none focus:border-[#66fcf1]"
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.androidVersion} • {d.connectionType}) — {d.status}
              </option>
            ))}
          </select>
        ) : (
          <div className="p-3 bg-yellow-500/10 border border-yellow-500/30 rounded-lg text-yellow-300 text-xs">
            Bağlı cihaz bulunamadı. Lütfen bir Android telefon bağlayın.
          </div>
        )}
      </div>

      {/* Footer Action Bar */}
      <div className="flex items-center justify-between pt-2">
        <button
          onClick={onBack}
          className="px-6 py-2.5 rounded-lg font-medium text-white hover:bg-white/10 text-xs transition-colors"
        >
          Geri
        </button>

        <button
          onClick={handlePrepareTestPlan}
          disabled={!normalizedPlan || selectedSuiteNames.length === 0}
          className="px-8 py-2.5 rounded-lg font-bold text-xs bg-[#66fcf1] hover:bg-[#45a29e] disabled:opacity-40 disabled:hover:bg-[#66fcf1] text-black transition-all shadow-lg shadow-[#66fcf1]/20 flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed"
        >
          <Search size={15} />
          <span>{testType === 'DEEP_LINK' ? 'DEEP LINK TESTLERİNİ İNCELE & BAŞLAT' : 'TEST PLANINI HAZIRLA'}</span>
        </button>
      </div>
    </div>
  );
};
