export type ElementRole =
  | 'BUTTON'
  | 'TEXT'
  | 'INPUT'
  | 'IMAGE'
  | 'IMAGEBUTTON'
  | 'CHECKBOX'
  | 'SWITCH'
  | 'LIST'
  | 'SCROLLCONTAINER'
  | 'UNKNOWN';

export interface UIElement {
  id: string;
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
  bounds: [number, number, number, number]; // [x1, y1, x2, y2]
  centerX: number;
  centerY: number;
  visible: boolean;
  role: ElementRole;
}

export interface ScreenModel {
  deviceId: string;
  packageName: string;
  screenWidth: number;
  screenHeight: number;
  timestamp: number;
  elementCount: number;
  clickableElementCount: number;
  scrollableElementCount: number;
  rawXml?: string;
  xmlSizeBytes?: number;
  xmlHash?: string;
  elements: UIElement[];
}

export interface ElementMatchResult {
  element: UIElement;
  matchReason: string;
  confidenceScore: number;
}
