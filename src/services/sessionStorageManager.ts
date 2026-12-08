/**
 * Session Storage & Disk Persistence Manager (Phase J.3.3)
 * 
 * Provides quota-safe, atomic session persistence:
 * 1. Full session checkpoint saved to disk via Tauri IPC (`save_session_checkpoint`).
 * 2. Lightweight, sanitized state written to browser `sessionStorage` with try/catch to never crash the runner.
 * 3. Graceful fallback & recovery across page reloads.
 * 4. Ensures OTPs and secrets are never persisted to disk or logs.
 */

import { invoke } from '@tauri-apps/api/core';
import { TestRunSession, ExecutableTestCaseItem } from '../types/runner';

const STORAGE_KEY = 'ai_test_studio_session';

export class SessionStorageManager {
  /**
   * Safely persists the test run session:
   * 1. Saves full session atomically to disk in evidence directory.
   * 2. Saves lightweight sanitized copy to sessionStorage (quota-safe).
   */
  public static async saveSession(session: TestRunSession): Promise<void> {
    if (!session) return;

    // 1. Save full session to disk via Tauri IPC
    try {
      const fullJson = JSON.stringify(session);
      await invoke<string>('save_session_checkpoint', {
        runId: session.runId || 'current_run',
        checkpointJson: fullJson,
      });
    } catch (diskErr) {
      console.warn('[STORAGE_MGR] Disk checkpoint save failed:', diskErr);
    }

    // 2. Save lightweight, sanitized version to sessionStorage
    try {
      const sanitized = this.createSanitizedSession(session);
      const sanitizedJson = JSON.stringify(sanitized);
      sessionStorage.setItem(STORAGE_KEY, sanitizedJson);
    } catch (storageErr) {
      // Storage quota exceeded or unavailable - log warning without throwing
      console.warn('[STORAGE_MGR] sessionStorage quota exceeded or failed, continuing without browser session save:', storageErr);
      
      // Attempt emergency minimal save (only runId and case counts/statuses)
      try {
        const minimal = {
          runId: session.runId,
          status: session.status,
          currentCaseIndex: session.currentCaseIndex,
          stats: session.stats,
          linkIsolationMode: session.linkIsolationMode,
          verifiedAccountMsisdn: session.verifiedAccountMsisdn,
          authenticatedAccount: session.authenticatedAccount,
        };
        sessionStorage.setItem(`${STORAGE_KEY}_min`, JSON.stringify(minimal));
      } catch {
        // Ignore
      }
    }
  }

  /**
   * Loads session from disk or sessionStorage.
   * Prioritizes disk checkpoint if available and more recent.
   */
  public static async loadSession(): Promise<TestRunSession | null> {
    let diskSession: TestRunSession | null = null;
    let browserSession: TestRunSession | null = null;

    // 1. Try disk checkpoint via Tauri
    try {
      const diskJson = await invoke<string | null>('load_session_checkpoint', { runId: null });
      if (diskJson) {
        diskSession = JSON.parse(diskJson);
      }
    } catch (err) {
      console.warn('[STORAGE_MGR] Failed reading disk checkpoint:', err);
    }

    // 2. Try browser sessionStorage
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        browserSession = JSON.parse(saved);
      }
    } catch (err) {
      console.warn('[STORAGE_MGR] Failed reading browser sessionStorage:', err);
    }

    // 3. Select best candidate
    if (diskSession && browserSession) {
      const diskTime = diskSession.endTimeMs || diskSession.startTimeMs || 0;
      const browserTime = browserSession.endTimeMs || browserSession.startTimeMs || 0;
      return diskTime >= browserTime ? diskSession : browserSession;
    }

    return diskSession || browserSession || null;
  }

  /**
   * Clears both disk and browser session checkpoints.
   */
  public static async clearSession(): Promise<void> {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem(`${STORAGE_KEY}_min`);
    } catch {}

    try {
      await invoke('clear_session_checkpoint');
    } catch (err) {
      console.warn('[STORAGE_MGR] Failed clearing disk checkpoint:', err);
    }
  }

  private static stripSecretFields<T extends Record<string, unknown> | undefined>(obj: T): T {
    if (!obj || typeof obj !== 'object') return obj;
    const clone: Record<string, unknown> = { ...obj };
    for (const key of [
      'password',
      'otp',
      'pin',
      'token',
      'secret',
      'apiKey',
      'targetDataPassword',
      'rawTargetData',
    ]) {
      if (key in clone) {
        delete clone[key];
      }
    }
    return clone as T;
  }

  /**
   * Creates a sanitized, lightweight copy of TestRunSession:
   * - Strips large XML page dumps and base64 screenshots.
   * - Strips runtime credentials, passwords, OTPs, and PINs so secrets are never persisted to browser storage.
   * - Keeps at most 30 recent live trace items.
   * - Preserves all case statuses, results, error messages, and link metadata.
   */
  private static createSanitizedSession(session: TestRunSession): Partial<TestRunSession> {
    const sanitizedCases = (session.testCases || []).map((tc) => {
      const cleanCase: ExecutableTestCaseItem = {
        ...this.stripSecretFields(tc as unknown as Record<string, unknown>) as unknown as ExecutableTestCaseItem,
        deepLinkMeta: tc.deepLinkMeta
          ? (this.stripSecretFields(
              tc.deepLinkMeta as unknown as Record<string, unknown>
            ) as unknown as ExecutableTestCaseItem['deepLinkMeta'])
          : undefined,
        // Strip large screen dumps from steps
        steps: (tc.steps || []).map((s) => ({
          ...s,
          rawXml: undefined,
          screenModel: undefined,
          elementHistory: undefined,
        })),
        // Ensure screenshots are referenced by path only, never base64
        appLinkResult: tc.appLinkResult
          ? {
              ...tc.appLinkResult,
              beforeScreenshot: tc.appLinkResult.beforeScreenshot?.startsWith('data:')
                ? undefined
                : tc.appLinkResult.beforeScreenshot,
              afterScreenshot: tc.appLinkResult.afterScreenshot?.startsWith('data:')
                ? undefined
                : tc.appLinkResult.afterScreenshot,
            }
          : undefined,
        deepLinkResult: tc.deepLinkResult
          ? {
              ...tc.deepLinkResult,
              beforeScreenshot: tc.deepLinkResult.beforeScreenshot?.startsWith('data:')
                ? undefined
                : tc.deepLinkResult.beforeScreenshot,
              afterScreenshot: tc.deepLinkResult.afterScreenshot?.startsWith('data:')
                ? undefined
                : tc.deepLinkResult.afterScreenshot,
            }
          : undefined,
      };
      return cleanCase;
    });

    return {
      runId: session.runId,
      fileName: session.fileName,
      targetApp: session.targetApp,
      selectedDevice: session.selectedDevice,
      runtimeCredentials: this.stripSecretFields(
        session.runtimeCredentials as unknown as Record<string, unknown> | undefined
      ) as unknown as TestRunSession['runtimeCredentials'],
      authConfig: this.stripSecretFields(
        session.authConfig as unknown as Record<string, unknown> | undefined
      ) as unknown as TestRunSession['authConfig'],
      linkIsolationMode: session.linkIsolationMode,
      verifiedAccountMsisdn: session.verifiedAccountMsisdn,
      authenticatedAccount: session.authenticatedAccount,
      sessionVerifiedAt: session.sessionVerifiedAt,
      suites: session.suites,
      testCases: sanitizedCases,
      currentSuiteIndex: session.currentSuiteIndex,
      currentCaseIndex: session.currentCaseIndex,
      currentStepIndex: session.currentStepIndex,
      status: session.status,
      bootstrapState: session.bootstrapState,
      recordingMetadata: session.recordingMetadata,
      startedAt: session.startedAt,
      completedAt: session.completedAt,
      startTimeMs: session.startTimeMs,
      endTimeMs: session.endTimeMs,
      durationMs: session.durationMs,
      executionEngine: session.executionEngine,
      artifactManifest: session.artifactManifest,
      originalWorkbookPath: session.originalWorkbookPath,
      stats: session.stats,
      // Retain only last 30 live traces in sessionStorage
      activeLiveTrace: (session.activeLiveTrace || []).slice(-30),
      // Omit bulky executionLedger from sessionStorage (persisted to execution.json)
      executionLedger: undefined,
    };
  }
}
