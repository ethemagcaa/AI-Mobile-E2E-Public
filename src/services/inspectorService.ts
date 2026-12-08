import { invoke } from '@tauri-apps/api/core';
import { ScreenModel, ElementMatchResult } from '../types/inspector';

export class InspectorService {
  private static isTauri(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }

  /**
   * Cihazın mevcut ekranındaki UI hiyerarşisini çeker ve ScreenModel döndürür.
   */
  static async inspectScreen(deviceId: string): Promise<ScreenModel> {
    if (!this.isTauri()) {
      throw new Error('Tauri masaüstü ortamı tespit edilemedi.');
    }
    return await invoke<ScreenModel>('inspect_screen', { deviceId });
  }

  /**
   * Ekrandaki öğeler arasında sorgu ile deterministik eşleştirme yapar.
   */
  static async findElement(
    deviceId: string,
    query: string
  ): Promise<ElementMatchResult | null> {
    if (!this.isTauri()) {
      return null;
    }
    return await invoke<ElementMatchResult | null>('find_element', {
      deviceId,
      query,
    });
  }
}
