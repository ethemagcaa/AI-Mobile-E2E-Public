import { invoke } from '@tauri-apps/api/core';
import { HistoricalRunSummary } from '../types/runner';

export class RunHistoryService {
  private static isTauri(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }

  /**
   * Evidence dizinindeki gerçek test koşumlarını listeler.
   */
  static async getHistoricalRuns(): Promise<HistoricalRunSummary[]> {
    if (!this.isTauri()) {
      return [];
    }
    try {
      const runs = await invoke<HistoricalRunSummary[]>('list_historical_runs');
      return runs || [];
    } catch (err) {
      console.error('[RunHistoryService] Gerçek koşum geçmişi alınamadı:', err);
      return [];
    }
  }

  /**
   * Belirtilen dosya veya klasörü sistem varsayılan uygulamasıyla açar.
   */
  static async openPath(path: string): Promise<void> {
    if (!this.isTauri() || !path) return;
    try {
      await invoke('open_folder_path', { path });
    } catch (err) {
      console.error('[RunHistoryService] Yol açılamadı:', path, err);
    }
  }

  /**
   * Belirli bir koşuma ait execution.json içeriğini okur.
   */
  static async getRunExecutionDetails(runDir: string): Promise<any[] | null> {
    if (!this.isTauri() || !runDir) return null;
    try {
      const details = await invoke<any>('read_run_execution_details', { runDir });
      return Array.isArray(details) ? details : null;
    } catch (err) {
      console.error('[RunHistoryService] Detaylar alınamadı:', err);
      return null;
    }
  }
}
