import { Target } from '../dsl/types';
import { UIElement } from '../../types/inspector';

export type Rect = [number, number, number, number]; // [x1, y1, x2, y2]

export interface UiElement {
  id: string; // e.g. "e1", "e2", ...
  rawId?: string; // resource-id if available
  text: string;
  contentDescription: string;
  resourceId: string;
  className: string;
  packageName: string;
  clickable: boolean;
  enabled: boolean;
  focusable: boolean;
  focused: boolean;
  scrollable: boolean;
  selected: boolean;
  checked: boolean;
  bounds: Rect; // [x1, y1, x2, y2]
  centerX: number;
  centerY: number;
  visible: boolean;
  role: string;
  actionableAncestorId?: string;
  raw?: UIElement;
}

export interface ScrollContainer {
  id: string;
  stableKey: string;
  title: string; // En yakın header text veya semanticContext (örn: "Misafir İşlemler")
  direction: 'HORIZONTAL' | 'VERTICAL' | 'AUTO';
  bounds: Rect;
  centerX: number;
  centerY: number;
  elementIds: string[];
}

export interface DialogInfo {
  bounds: Rect;
  elementIds: string[];
  title?: string;
}

export interface WebRegion {
  id: string;
  bounds: Rect;
  nativeChildCount: number;
  isOpaque: boolean;
}

export interface ForegroundLayer {
  id: string;
  type: 'DIALOG' | 'MODAL_CARD' | 'BOTTOM_SHEET' | 'CONTAINER';
  bounds: Rect;
  elementIds: string[];
  depth: number;
}

export interface ScreenSnapshot {
  id: string; // Her gözlemde benzersiz ID
  packageName: string;
  screen: { w: number; h: number };
  elements: UiElement[]; // Numaralı elemanlar: e1, e2, ...
  containers: ScrollContainer[]; // stableKey + başlık + yön
  dialog?: DialogInfo; // Modal tespit edildiyse
  webRegions?: WebRegion[]; // WebView alanları ve opaklık durumu
  foregroundLayers?: ForegroundLayer[]; // Ön katmanlar (kart/modal/dialog)
  fingerprint: string; // Görünür metinler + yapıdan hash (ekran kimliği)
  screenshotPath?: string;
  screenshotBase64?: string;
  rawXml?: string;
  xmlSizeBytes?: number;
  xmlHash?: string;
  timestamp: number;
}

export interface CandidateScore {
  elementId: string;
  element: UiElement;
  totalScore: number;
  inForegroundLayer?: boolean;
  layerDepth?: number;
  breakdown: {
    textMatch: number;
    descMatch: number;
    resourceIdRoleMatch: number;
    classKindMatch: number;
    regionMatch: number;
    actionableBonus: number;
    penalties: number;
  };
  reasons: string[];
}

export type ResolutionType = 'CACHE' | 'NATIVE' | 'AI_SOM' | 'VISUAL' | 'NONE';

export interface DecisionRecord {
  target: Target;
  scope: 'ALL' | 'DIALOG' | 'CONTAINER';
  scopeContainerTitle?: string;
  candidateCount: number;
  candidates: CandidateScore[];
  winner: UiElement | null;
  winnerScore?: number;
  resolutionType?: ResolutionType;
  visualBox?: Rect;
  usedAi: boolean;
  aiPrompt?: string;
  aiResponse?: {
    elementId?: string | null;
    box?: Rect | null;
    confidence: number;
    reason: string;
  };
  reason: string;
  timestamp: number;
}

export interface ResolveResult {
  found: boolean;
  element: UiElement | null;
  tapCoordinates?: [number, number];
  visualBox?: Rect;
  resolutionType?: ResolutionType;
  decision: DecisionRecord;
  confidence: number;
  isLowConfidence?: boolean;
}

export interface ResolveOptions {
  aiClient?: any;
  model?: string;
  locatorMemory?: Map<string, string>; // fingerprint+targetHash -> elementId
  forceAi?: boolean;
  skipAi?: boolean;
}
