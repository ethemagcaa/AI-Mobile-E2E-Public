export interface SafeXlsxCell {
  v: string | number | boolean;
  t?: 's' | 'n' | 'b';
}

export interface SafeXlsxColInfo {
  wch?: number;
}

export interface SafeXlsxWorksheet {
  '!ref'?: string;
  '!cols'?: SafeXlsxColInfo[];
  [cellAddress: string]: any;
}

export interface SafeXlsxWorkbook {
  SheetNames: string[];
  Sheets: Record<string, SafeXlsxWorksheet>;
  Workbook?: {
    Sheets?: Array<{ name: string; Hidden?: number }>;
  };
  Props?: Record<string, unknown>;
}

export const EXCEL_SECURITY_LIMITS: Readonly<{
  MAX_COMPRESSED_BYTES: number;
  MAX_DECOMPRESSED_BYTES: number;
  MAX_SHEETS: number;
  MAX_ROWS_PER_SHEET: number;
  MAX_COLS_PER_SHEET: number;
  MAX_TOTAL_CELLS: number;
}>;

export function read(
  data: Uint8Array | ArrayBuffer | ArrayBufferView,
  options?: Record<string, unknown>
): SafeXlsxWorkbook;

export function write(
  workbook: SafeXlsxWorkbook,
  options?: Record<string, unknown>
): Uint8Array<ArrayBuffer>;

export const utils: {
  book_new(): SafeXlsxWorkbook;
  aoa_to_sheet(rows: any[][]): SafeXlsxWorksheet;
  json_to_sheet(records: Record<string, any>[]): SafeXlsxWorksheet;
  sheet_to_json<T = any>(
    sheet: SafeXlsxWorksheet,
    options?: { header?: 1; defval?: any }
  ): T[];
  book_append_sheet(
    workbook: SafeXlsxWorkbook,
    sheet: SafeXlsxWorksheet,
    name: string
  ): void;
  encode_cell(coord: { r: number; c: number }): string;
  decode_cell(ref: string): { r: number; c: number };
  encode_col(colIdx: number): string;
  decode_col(colStr: string): number;
  encode_range(range: { s: { r: number; c: number }; e: { r: number; c: number } }): string;
  decode_range(ref: string): { s: { r: number; c: number }; e: { r: number; c: number } };
};

declare const SafeXlsx: {
  EXCEL_SECURITY_LIMITS: typeof EXCEL_SECURITY_LIMITS;
  read: typeof read;
  write: typeof write;
  utils: typeof utils;
};

export default SafeXlsx;
