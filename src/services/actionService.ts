import { invoke } from '@tauri-apps/api/core';
import { Action, ActionResult } from '../types/action';

export class ActionService {
  private static isTauri(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }

  /**
   * ActionEngine üzerinden deterministik eylemi (OBSERVE -> RESOLVE -> ACT -> OBSERVE -> VERIFY) yürütür.
   */
  static async executeAction(deviceId: string, action: Action): Promise<ActionResult> {
    if (!this.isTauri()) {
      throw new Error('Tauri masaüstü ortamı tespit edilemedi.');
    }
    return await invoke<ActionResult>('execute_action', { deviceId, action });
  }

  /**
   * Türkçe basit komut metnini yapısal Action nesnesine çevirir.
   */
  static async parseTurkishCommand(input: string): Promise<Action> {
    if (!this.isTauri()) {
      throw new Error('Tauri masaüstü ortamı tespit edilemedi.');
    }
    return await invoke<Action>('parse_turkish_command', { input });
  }

  /**
   * Eylem geçmişini sorgular.
   */
  static async getActionHistory(): Promise<ActionResult[]> {
    if (!this.isTauri()) return [];
    return await invoke<ActionResult[]>('get_action_history');
  }

  /**
   * Eylem geçmişini temizler.
   */
  static async clearActionHistory(): Promise<void> {
    if (!this.isTauri()) return;
    return await invoke<void>('clear_action_history');
  }
}
