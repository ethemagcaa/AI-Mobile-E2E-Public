import { UIElement } from './inspector';

export type ActionType =
  | 'OPEN'
  | 'OPEN_APP'
  | 'TAP'
  | 'TYPE'
  | 'INPUT_TEXT'
  | 'SWIPE'
  | 'SWIPE_UP'
  | 'SWIPE_DOWN'
  | 'SWIPE_LEFT'
  | 'SWIPE_RIGHT'
  | 'BACK'
  | 'HOME'
  | 'WAIT';

export interface Action {
  type: ActionType;
  target?: string;
  text?: string;
  x?: number;
  y?: number;
  coordinates?: [number, number];
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
  valueRef?: string;
  durationMs?: number;
}

export type ActionStatus = 'PASS' | 'FAIL' | 'BLOCKED';

export interface ActionTraceStep {
  step: string; // "OBSERVE" | "RESOLVE" | "ACT" | "VERIFY" | ...
  description: string;
  details?: string;
  timestamp: number;
}

export interface ActionResult {
  id: string;
  action: Action;
  status: ActionStatus;
  errorCode?: string;
  message: string;
  adbCommand?: string;
  matchedElement?: UIElement;
  matchReason?: string;
  matchScore?: number;
  beforePackage: string;
  afterPackage: string;
  beforeElementsCount: number;
  afterElementsCount: number;
  screenChanged: boolean;
  packageChanged: boolean;
  durationMs: number;
  timestamp: number;
  trace: ActionTraceStep[];
}
