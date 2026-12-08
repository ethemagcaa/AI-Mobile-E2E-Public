export type SheetType = 'TEST_DATA' | 'TEST_CASES' | 'IGNORE' | 'UNKNOWN';

export type BindingStatus = 'AUTO_BOUND' | 'AMBIGUOUS_DATA' | 'UNRESOLVED' | 'MANUAL' | 'NOT_REQUIRED';

export interface RawSheet {
  name: string;
  totalRows: number;
  totalColumns: number;
  detectedHeaderRow: number;
  headers: string[];
  previewRows: string[][];
  allRows: string[][];
}

export interface WorkbookMetadata {
  fileName: string;
  fileSizeBytes: number;
  filePath?: string;
  rawBytes?: Uint8Array;
  sheets: RawSheet[];
}

export interface SheetClassificationConfig {
  sheetName: string;
  classification: SheetType;
  testDataBinding?: string; // e.g. "TD-001" or "PROFILE_1"
  headerRowIndex?: number;
  columnMapping: Record<string, string>; // Concept -> Column Name in Excel
}

export interface TestDataCandidate {
  recordId: string;
  key: string;
  profile?: string;
  subProfile?: string;
  maskedMsisdn: string;
  confidence: number;
  reason: string;
}

export interface RuntimeCredentials {
  profileKey?: string;
  msisdn?: string;
  maskedMsisdn?: string;
  password?: string;
  pin?: string;
  otp?: string;
  fastLoginCode?: string;
}

export interface TestDataBinding {
  status: BindingStatus;
  sourceSheet?: string;
  profileKey?: string;
  profile?: string;
  subProfile?: string;
  recordId?: string;
  maskedMsisdn?: string;
  rawMsisdn?: string;
  msisdn?: string;
  password?: string;
  pin?: string;
  otp?: string;
  fastLoginCode?: string;
  bindingMode?: 'AUTO' | 'MANUAL';
  bindingMethod: string;
  confidence: number;
  candidates: TestDataCandidate[];
}

export interface TestDataRecord {
  id: string;
  key: string;
  sourceSheet?: string;
  profile?: string;
  subProfile?: string;
  msisdn?: string;
  maskedMsisdn?: string;
  fields: Record<string, string>;
}

export interface TestStep {
  order: number;
  originalActionText: string;
  originalExpectedResult?: string;
  targetData?: string;
  excelRowNumber?: number;
}

import { LinkExecutionSubResult, FinalCaseOutcome } from './linkTest';

export interface DeepLinkDetails {
  shortUri?: string; // App Link from Deeplink/Link column (e.g. https://demo.app.link/...)
  directUri?: string; // Deep Link from Deeplink column (e.g. demoapp://...)
  appLinkUri?: string;
  deepLinkUri?: string;
  segment: string;
  notes: string;
  expectedDestination: string;
  requiresLogin: boolean;
  authRequirementAmbiguous?: boolean;
  targetAccount?: string;
  maskedTargetData?: string;
  rawTargetData?: string;
  targetDataPassword?: string; // In-memory secret OTP/password only; never persisted to JSON/exports
  hasTargetDataPassword?: boolean;
  authStatus?: string;
  appLinkStatus?: string;
  appLinkDurationMs?: number;
  appLinkError?: string;
  appLinkResult?: LinkExecutionSubResult;
  deepLinkStatus?: string;
  deepLinkDurationMs?: number;
  deepLinkError?: string;
  deepLinkResult?: LinkExecutionSubResult;
  overallResult?: FinalCaseOutcome | string;
}

export interface TestCase {
  id: string;
  testCaseId?: string;
  name: string;
  originalCaseId?: string;
  precondition?: string;
  description?: string;
  priority?: string;
  tag?: string;
  targetData?: string;
  targetDataPassword?: string; // Secret in memory only
  segment?: string;
  appLinkUri?: string;
  deepLinkUri?: string;
  expectedDestination?: string;
  requiresLogin?: boolean;
  authRequirementAmbiguous?: boolean;
  appLinkResult?: LinkExecutionSubResult;
  deepLinkResult?: LinkExecutionSubResult;
  overallResult?: FinalCaseOutcome | string;
  sourceSheet?: string;
  excelRowNumber?: number;
  steps: TestStep[];
  deepLinkDetails?: DeepLinkDetails;
}

export interface TestSuite {
  id: string;
  name: string;
  sourceSheet: string;
  testDataBinding?: string;
  dataBinding?: TestDataBinding;
  cases: TestCase[];
}

export interface ImportValidationReport {
  totalImportedCases: number;
  totalImportedSteps: number;
  totalTestDataRecords: number;
  warnings: string[];
  errors: string[];
  ignoredRowsCount: number;
}

export type AuthMode = 'AUTO_DETECT' | 'OTP' | 'FAST_LOGIN' | 'PASSWORD' | 'NO_AUTH';

export interface RunAuthConfig {
  mode: AuthMode;
  otp?: string;
  fastLoginCode?: string;
  password?: string;
  pin?: string;
  source?: 'EXCEL' | 'MANUAL' | 'MIXED';
  ready: boolean;
}

export interface NormalizedTestPlan {
  fileName: string;
  originalWorkbookPath?: string;
  originalWorkbookBytes?: Uint8Array;
  testData: TestDataRecord[];
  suites: TestSuite[];
  authConfig?: RunAuthConfig;
  compiledPlan?: import('../engine/dsl/types').CompiledPlan;
  validation: ImportValidationReport;
  testType?: 'SCENARIO' | 'DEEP_LINK';
  isDeepLinkPlan?: boolean;
}

export interface NormalizeWorkbookRequest {
  fileName: string;
  sheets: SheetClassificationConfig[];
  rawSheets: RawSheet[];
}

// Available column mapping concepts
export const TEST_CASE_CONCEPTS = [
  { id: 'ACTION_TEXT', label: 'İşlem / Adım Metni (Zorunlu)', required: true },
  { id: 'EXPECTED_RESULT', label: 'Beklenen Sonuç', required: false },
  { id: 'CASE_ID', label: 'Senaryo ID (TC_01 vb.)', required: false },
  { id: 'CASE_NAME', label: 'Senaryo Adı / Başlık', required: false },
  { id: 'STEP_NO', label: 'Adım Sıra No', required: false },
  { id: 'TARGET_DATA', label: 'Hedef Test Verisi (Target Data)', required: false },
  { id: 'PRECONDITION', label: 'Ön Koşul', required: false },
  { id: 'DESCRIPTION', label: 'Açıklama', required: false },
  { id: 'PRIORITY', label: 'Öncelik (High/Medium/Low)', required: false },
  { id: 'TAG', label: 'Etiket / Kategori', required: false },
] as const;

export const TEST_DATA_CONCEPTS = [
  { id: 'DATA_KEY', label: 'Kullanıcı / Veri Tipi / Profil', required: true },
  { id: 'SUB_PROFILE', label: 'Alt Profil / Operatör / Tanım', required: false },
  { id: 'MSISDN', label: 'Telefon No (MSISDN)', required: false },
  { id: 'PASSWORD', label: 'Şifre / PIN', required: false },
  { id: 'EMAIL', label: 'E-posta', required: false },
  { id: 'DESCRIPTION', label: 'Açıklama / Not', required: false },
  { id: 'CUSTOM_1', label: 'Özel Alan 1', required: false },
  { id: 'CUSTOM_2', label: 'Özel Alan 2', required: false },
] as const;
