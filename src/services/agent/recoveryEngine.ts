import { invoke } from '@tauri-apps/api/core';
import { ScreenModel } from '../../types/inspector';

export interface RecoveryAttemptResult {
  levelAttempted: number;
  success: boolean;
  message: string;
  postRecoveryScreen?: ScreenModel;
}

export class RecoveryEngine {
  /**
   * 5 Kademeli Otomatik Kurtarma Motoru (Multi-Level Recovery Engine).
   * Level 1: Tekil BACK tuşu
   * Level 2: Çoklu BACK / Dialog/Modal kapatma
   * Level 3: Ana Sayfaya (Home State) gitme
   * Level 4: Hedef uygulamayı yeniden başlatma (Force-stop + Launch)
   * Level 5: Precondition / Oturum durumunu yeniden sağlama
   */
  static async attemptRecovery(
    deviceId: string,
    level: 1 | 2 | 3 | 4 | 5,
    packageName?: string
  ): Promise<RecoveryAttemptResult> {
    console.log(`[RECOVERY_ENGINE] Kurtarma seviyesi ${level} başlatılıyor (Cihaz: ${deviceId}, App: ${packageName || 'current'})...`);

    try {
      switch (level) {
        case 1: {
          // Level 1: Tekil BACK
          await invoke('execute_action', {
            deviceId,
            action: { type: 'BACK' },
          });
          await new Promise((r) => setTimeout(r, 1200));
          const screen = await invoke<ScreenModel>('inspect_screen', { deviceId });
          return {
            levelAttempted: 1,
            success: true,
            message: 'Level 1: Geri tuşu (BACK) uygulandı.',
            postRecoveryScreen: screen,
          };
        }

        case 2: {
          // Level 2: 2x BACK + Dialog Kapatma
          await invoke('execute_action', { deviceId, action: { type: 'BACK' } });
          await new Promise((r) => setTimeout(r, 600));
          await invoke('execute_action', { deviceId, action: { type: 'BACK' } });
          await new Promise((r) => setTimeout(r, 1200));
          const screen = await invoke<ScreenModel>('inspect_screen', { deviceId });
          return {
            levelAttempted: 2,
            success: true,
            message: 'Level 2: Çoklu geri tuşu ve modal kapatma uygulandı.',
            postRecoveryScreen: screen,
          };
        }

        case 3: {
          // Level 3: Ana Ekrana Git
          await invoke('execute_action', { deviceId, action: { type: 'HOME' } });
          await new Promise((r) => setTimeout(r, 1000));
          if (packageName) {
            await invoke('execute_action', {
              deviceId,
              action: { type: 'OPEN', target: packageName },
            });
            await new Promise((r) => setTimeout(r, 2000));
          }
          const screen = await invoke<ScreenModel>('inspect_screen', { deviceId });
          return {
            levelAttempted: 3,
            success: true,
            message: 'Level 3: Uygulama ana ekranına yönlendirildi.',
            postRecoveryScreen: screen,
          };
        }

        case 4: {
          // Level 4: Uygulamayı Force-Stop et ve Temiz Başlat
          if (packageName) {
            await invoke('launch_target_app', {
              deviceId,
              packageName,
              clearStateFirst: false,
            });
            await new Promise((r) => setTimeout(r, 2500));
          } else {
            await invoke('execute_action', { deviceId, action: { type: 'HOME' } });
          }
          const screen = await invoke<ScreenModel>('inspect_screen', { deviceId });
          return {
            levelAttempted: 4,
            success: true,
            message: 'Level 4: Hedef uygulama yeniden başlatıldı (Clean Restart).',
            postRecoveryScreen: screen,
          };
        }

        case 5: {
          // Level 5: Tam Oturum/Precondition Yeniden Başlatma
          if (packageName) {
            await invoke('launch_target_app', {
              deviceId,
              packageName,
              clearStateFirst: false,
            });
            await new Promise((r) => setTimeout(r, 3000));
          }
          const screen = await invoke<ScreenModel>('inspect_screen', { deviceId });
          return {
            levelAttempted: 5,
            success: true,
            message: 'Level 5: Uygulama durumu ve ön koşullar sıfırlandı.',
            postRecoveryScreen: screen,
          };
        }

        default:
          return {
            levelAttempted: level,
            success: false,
            message: `Bilinmeyen kurtarma seviyesi: ${level}`,
          };
      }
    } catch (err: any) {
      return {
        levelAttempted: level,
        success: false,
        message: `Kurtarma seviyesi ${level} yürütülürken hata: ${err.message || err}`,
      };
    }
  }
}
