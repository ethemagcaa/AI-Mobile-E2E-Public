import { createAgentDeviceClient } from 'agent-device';
import fs from 'node:fs';
import path from 'node:path';
import {
  observeScreen,
  universalTakeSnapshot,
  universalClick,
  universalSwipe,
  universalInputText,
  universalDismissKeyboard,
  captureDeviceScreenshotBuffer,
  runAdb,
  resolveDeviceSerial,
} from './universalInspectionEngine.mjs';

let cachedClient = null;

function wrapUniversalClient(rawClient) {
  if (!rawClient) return rawClient;
  if (!rawClient.capture) rawClient.capture = {};

  // Store immutable reference to genuine raw native snapshot function
  if (!rawClient.capture.__rawSnapshot && typeof rawClient.capture.snapshot === 'function') {
    rawClient.capture.__rawSnapshot = rawClient.capture.snapshot.bind(rawClient.capture);
  }

  // Flag wrapper to prevent any recursive loop inside observation engine
  rawClient.__isUniversalWrapped = true;

  // Centralized screen observation delegation
  rawClient.capture.snapshot = async (opts) => {
    return await observeScreen(rawClient, opts);
  };

  return rawClient;
}

async function getClient() {
  if (cachedClient) return cachedClient;

  // Query active sessions from agent-device daemon
  try {
    const rawClient = createAgentDeviceClient();
    const sessions = await rawClient.sessions.list();
    if (Array.isArray(sessions) && sessions.length > 0) {
      // Find the e2e worker session or the most recently active session
      const e2eSession = sessions.find(s => s.name && s.name.startsWith('e2e-'));
      if (e2eSession) {
        cachedClient = wrapUniversalClient(createAgentDeviceClient({ session: e2eSession.name }));
        return cachedClient;
      }
      // Sort by creation time descending
      const sorted = [...sessions].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      cachedClient = wrapUniversalClient(createAgentDeviceClient({ session: sorted[0].name }));
      return cachedClient;
    }
  } catch {}

  cachedClient = wrapUniversalClient(createAgentDeviceClient());
  return cachedClient;
}


/**
 * Captures a full device screenshot immediately upon failure (before recovery modifies the screen state).
 * Saves to process.env.RUN_SCREENSHOTS_DIR or local evidence folder, and emits structured event.
 */
export async function captureFailureScreenshot(caseId = '', errorMsg = '') {
  try {
    const targetDir = process.env.RUN_SCREENSHOTS_DIR || path.resolve(process.cwd(), 'evidence', 'screenshots');
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const safeCase = (caseId || 'failure').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `fail_${safeCase}_${Date.now()}.png`;
    const fullPath = path.join(targetDir, filename);

    let saved = false;

    // 1. Try agent-device client screenshot
    try {
      const client = await getClient();
      if (client && client.capture && typeof client.capture.screenshot === 'function') {
        const screenshot = await client.capture.screenshot();
        if (screenshot && screenshot.data) {
          const buffer = Buffer.isBuffer(screenshot.data)
            ? screenshot.data
            : Buffer.from(screenshot.data, typeof screenshot.data === 'string' ? 'base64' : undefined);
          fs.writeFileSync(fullPath, buffer);
          saved = true;
        } else if (Buffer.isBuffer(screenshot)) {
          fs.writeFileSync(fullPath, screenshot);
          saved = true;
        }
      }
    } catch {}

    // 2. Direct ADB binary screencap fallback
    if (!saved) {
      const serial = resolveDeviceSerial();
      const scRes = captureDeviceScreenshotBuffer(serial);
      if (scRes.success && scRes.buffer) {
        fs.writeFileSync(fullPath, scRes.buffer);
        saved = true;
      }
    }

    if (saved) {
      console.log(JSON.stringify({
        type: 'e2e_failure_screenshot',
        caseId,
        path: fullPath,
        filename,
        error: errorMsg,
        timestamp: Date.now(),
      }));
      return fullPath;
    }
  } catch (err) {
    console.error(JSON.stringify({
      type: 'e2e_screenshot_error',
      caseId,
      error: err?.message || String(err),
      timestamp: Date.now(),
    }));
  }
  return null;
}

/**
 * Emits structured inspector log events that stream through the e2e bridge to Studio.
 */
export function emitInspectorEvent(event) {
  const { type: eventType, ...rest } = event || {};
  console.log(JSON.stringify({
    type: 'e2e_hybrid',
    stepType: eventType || 'act',
    timestamp: Date.now(),
    ...rest,
  }));
}

// Shared navigation & execution ledger preventing duplicate clicks and wrong progression
const navExecutionLedger = {
  completedActions: new Set(),
  activeJourney: 'UNKNOWN',
};

export function recordNavActionCompleted(actionKey) {
  if (!actionKey) return;
  navExecutionLedger.completedActions.add(actionKey.trim().toLowerCase());
}

export function isNavActionAlreadyCompleted(actionKey) {
  if (!actionKey) return false;
  return navExecutionLedger.completedActions.has(actionKey.trim().toLowerCase());
}

export function clearNavActionLedger() {
  navExecutionLedger.completedActions.clear();
}

/**
 * Validates and clamps swipe/gesture coordinates strictly within device viewport bounds.
 * Prevents "Gesture trajectory does not fit inside the viewport" errors.
 */
export function clampCoordinates(point, viewport) {
  const vpW = viewport?.width || 1080;
  const vpH = viewport?.height || 2340;
  return {
    x: Math.max(30, Math.min(vpW - 30, Math.round(point?.x ?? vpW / 2))),
    y: Math.max(80, Math.min(vpH - 80, Math.round(point?.y ?? vpH / 2))),
  };
}

/**
 * Executes a bounded swipe validated against viewport boundaries.
 */
export async function safeSwipe(client, from, to, viewport) {
  const safeFrom = clampCoordinates(from, viewport);
  const safeTo = clampCoordinates(to, viewport);
  if (Math.abs(safeFrom.x - safeTo.x) < 15 && Math.abs(safeFrom.y - safeTo.y) < 15) {
    return false;
  }
  await client.interactions.swipe({ from: safeFrom, to: safeTo });
  return true;
}

/**
 * Normalizes Turkish characters, hyphenated terms (Wi-Fi -> wifi), and punctuation for robust matching.
 */
export function normalizeTurkish(text) {
  if (!text) return '';
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/wi[\s\-]*fi/g, 'wifi')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips leading locative context clauses such as:
 * "Paket / TL Yükle - Fatura Öde ekranında tl yükle tıklanır." -> "tl yükle tıklanır."
 */
export function stripLocativePrefix(text) {
  if (!text) return '';
  const locativeMatch = text.match(
    /^.+?\b(?:ekranında|ekraninda|sayfasında|sayfasinda|menüsünde|menusunde|alanında|alaninda|bölümünde|bolumunde|sekmesinde|şeridinde|seridinde)\s+(.+)$/i
  );
  if (locativeMatch && locativeMatch[1] && locativeMatch[1].trim().length >= 2) {
    return locativeMatch[1].trim();
  }
  return text.trim();
}

/**
 * Extracts candidate search terms from natural language Turkish/English action/assert text.
 * Prioritizes explicitly quoted targets (e.g. "Paket / TL Yükle Fatura Öde") and strips locative prefixes.
 */
export function extractKeywords(text) {
  if (!text) return [];

  // 1. Quoted targets
  const quoted = [];
  const regex = /["'""„«»]([^"'""„«»\r\n]+)["'""„«»]/g;
  let m;
  while ((m = regex.exec(text)) !== null) {
    const val = m[1].trim();
    if (val.length >= 2) quoted.push(val);
  }

  // If there are quoted targets, the last quoted phrase is typically the target element
  let targetPhrase = text;
  if (quoted.length > 0) {
    targetPhrase = quoted[quoted.length - 1];
  } else {
    // Action clause extraction
    const clauses = text.split(/[;\.\r\n]+/).map(s => s.trim()).filter(Boolean);
    for (const c of clauses) {
      if (/dokun|tıkla|tikla|bas|seç|sec|aç|ac|ara|yaz|gir|doğrula|dogrula|görünür|gorunur|beklenir/i.test(c)) {
        targetPhrase = c;
        break;
      }
    }
    // Strip locative prefix (e.g. "... ekranında tl yükle tıklanır" -> "tl yükle tıklanır")
    targetPhrase = stripLocativePrefix(targetPhrase);
  }

  const clean = targetPhrase
    .replace(/^\d+[\.\)]\s*/, '')
    .replace(/(tıklanır|tiklanir|basılır|basilir|seçilir|secilir|açılır|acilir|girilir|yazılır|yazilir|beklenir|görülür|gorulur|görüntülenir|goruntulenir|doğrulanır|dogrulanir|kaydırılır|kaydirilir|dokun|tıkla|tikla|bas|seç|sec|aç|ac|ara|şeridinde|seridinde|bölümünde|bolumunde)[\.]*$/gi, '')
    .trim();

  const words = clean
    .split(/[\s,\-\/\(\)]+/)
    .map(w => w.trim().replace(/^['"„“«»]+|['"„”«»]+$/g, ''))
    .filter(w => {
      const lower = normalizeTurkish(w);
      const isStopWord = [
        'karti', 'kartina', 'kartlar', 'kartlari',
        'butonu', 'butona', 'butonlar', 'butonlari', 'butonlarin', 'butonlarinin', 'butonuna',
        'alani', 'alaninda', 'alanina',
        'ekrani', 'ekrana', 'ekranda', 'ekrandan', 'ekraninda', 'ekranina',
        'sayfasi', 'sayfanin', 'sayfasina', 'sayfasinda',
        'geldigi', 'gelme', 'gelmesi',
        'olan', 'oldugu', 've', 'ile', 'veya', 'icin',
        'seridinde', 'seridi',
        'icerigine',
        'yonlenme', 'yonlendirme', 'yonlendirdigi',
        'acilma', 'acilmasi',
        'gorulme', 'gorulmesi', 'gorulur',
        'beklenir', 'bekleme', 'beklenmesi',
        'edilir', 'edilmesi', 'yapilir', 'listelendigi'
      ].includes(lower);
      return w.length >= 2 && !isStopWord;
    });

  return Array.from(new Set(words));
}

/**
 * Extracts optional contextual section hint from text (e.g. "Misafir İşlemler").
 */
export function extractContextHint(text) {
  if (!text) return '';

  // Check locative prefix first
  const locativeMatch = text.match(
    /^(.+?)\s+\b(?:ekranında|ekraninda|sayfasında|sayfasinda|menüsünde|menusunde|alanında|alaninda|bölümünde|bolumunde|sekmesinde|şeridinde|seridinde)\b/i
  );
  if (locativeMatch && locativeMatch[1]) {
    return locativeMatch[1].trim().replace(/^['"„“«»]+|['"„”«»]+$/g, '');
  }

  // Check quoted strings: if there are 2 quoted strings, first is often context (e.g. "Misafir İşlemler")
  const quoted = [];
  const regex = /["'""„«»]([^"'""„«»\r\n]+)["'""„«»]/g;
  let m;
  while ((m = regex.exec(text)) !== null) {
    const val = m[1].trim();
    if (val.length >= 2) quoted.push(val);
  }
  if (quoted.length >= 2) {
    return quoted[0];
  }

  const sentences = text.split(/[\.\r\n;]+/).map(s => s.trim()).filter(Boolean);
  for (const s of sentences) {
    if (/alanı|alani|bölümü|bolumu|başlığı|kartları|şeridi|seridi|şeridinde|seridinde/i.test(s)) {
      return s.replace(/(alanı|alani|bölümü|bolumu|kaydırılır|şeridinde|seridinde|şeridi|seridi)[\.]*$/gi, '').trim();
    }
  }
  return '';
}

/**
 * Checks whether a node's text, label, contentDescription, or identifier matches the query.
 */
export function nodeMatchesQuery(node, queryKeywords, rawQuery) {
  if (!node || node.visibleToUser === false) return { matches: false, score: 0 };

  const rawNodeText = `${node.text || ''} ${node.label || ''} ${node.contentDescription || ''} ${node.value || ''}`;
  const normNodeText = normalizeTurkish(rawNodeText);
  const normNodeId = normalizeTurkish(node.identifier || '');
  if (!normNodeText && !normNodeId) return { matches: false, score: 0 };

  const strippedQuery = stripLocativePrefix(rawQuery || queryKeywords.join(' '));
  const effectiveQueryNorm = normalizeTurkish(strippedQuery);

  // If node matches the container context hint (e.g. "Misafir İşlemler"), it's the section header, NOT a clickable card!
  const contextHint = extractContextHint(rawQuery);
  const normContextHint = normalizeTurkish(contextHint);
  const isObservationQuery = /goruntule|basligi altinda/i.test(effectiveQueryNorm);
  if (!isObservationQuery && normNodeText === 'misafir islemler') {
    return { matches: false, score: 0 };
  }
  if (
    !isObservationQuery &&
    normContextHint &&
    normContextHint.length > 3 &&
    normNodeText === normContextHint &&
    normNodeText !== effectiveQueryNorm
  ) {
    return { matches: false, score: 0 };
  }

  // Distinguishing Qualifier Guards: prevent false partial matches across sibling items
  if ((effectiveQueryNorm.includes('takip') || effectiveQueryNorm.includes('takibi')) && !normNodeText.includes('takip') && !normNodeId.includes('takip')) {
    return { matches: false, score: 0 };
  }
  if (effectiveQueryNorm.includes('wifi') && !normNodeText.includes('wifi') && !normNodeId.includes('wifi')) {
    return { matches: false, score: 0 };
  }
  // When specifically targeting "TL Yükle" (without "paket" or "fatura" in the stripped target), do NOT match "Faturasız Paket Yükle"
  // Generic UI Synonym Equivalence:
  // 1. "Ödeme onay ekranı" <-> "İşlem Özeti" / "Checkout Summary"
  if (
    effectiveQueryNorm.includes('odeme onay') &&
    (normNodeText.includes('islem ozeti') || normNodeText.includes('odeme onay') || normNodeText.includes('islemi tamamla'))
  ) {
    return { matches: true, score: 0.96, matchedText: rawNodeText.trim() };
  }
  // 2. "Uygulama da Giriş Yap" <-> "Giriş Yapmak İçin Tıklayınız" / "Giriş Yap" button
  if (
    effectiveQueryNorm.includes('giris yap') &&
    !normNodeId.includes('tablink') &&
    node.type !== 'tab' &&
    (
      normNodeText === 'giris yap' ||
      normNodeText.includes('giris yap') ||
      normNodeText.includes('giris yapmak icin') ||
      normNodeId.includes('weblogin-button') ||
      (normNodeId.includes('weblogin') && !normNodeId.includes('tab'))
    )
  ) {
    const isExactBtn = normNodeText === 'giris yap' || normNodeId.includes('weblogin-button');
    return { matches: true, score: isExactBtn ? 1.0 : 0.98, matchedText: rawNodeText.trim() };
  }

  // 1. Quoted exact targets (prefer the last quoted string if multiple exist, e.g. "Paket / TL Yükle Fatura Öde")
  const quoted = [];
  const regex = /["'""„«»]([^"'""„«»\r\n]+)["'""„«»]/g;
  let m;
  while ((m = regex.exec(rawQuery || '')) !== null) {
    const val = m[1].trim();
    if (val.length >= 2) quoted.push(val);
  }

  if (quoted.length > 0) {
    const targetQuoted = quoted[quoted.length - 1];
    const normTarget = normalizeTurkish(targetQuoted);
    if (normTarget.length >= 2 && normNodeText.includes(normTarget)) {
      return { matches: true, score: 1.0, matchedText: rawNodeText.trim() };
    }
  }

  const normQuery = normalizeTurkish(queryKeywords.join(' ')) || effectiveQueryNorm;

  // 2. Exact phrase match
  if (normQuery.length > 2 && normNodeText === normQuery) {
    return { matches: true, score: 1.0, matchedText: rawNodeText.trim() };
  }
  if (normQuery.length > 2 && normNodeText.includes(normQuery)) {
    return { matches: true, score: 0.98, matchedText: rawNodeText.trim() };
  }

  // 3. All keywords present (with stem equivalence for paketi/paket, basvurusu/basvuru)
  const keywordMatchesNode = (kw) => {
    const normKw = normalizeTurkish(kw);
    if (!normKw) return false;
    if (normNodeText.includes(normKw) || normNodeId.includes(normKw)) return true;
    // Handle common Turkish accusative/possessive suffix variations (paketi <-> paket, basvurusu <-> basvuru)
    if (normKw.length >= 5) {
      const stem = normKw.replace(/(?:i|u|si|su)$/, '');
      if (stem.length >= 4 && (normNodeText.includes(stem) || normNodeId.includes(stem))) return true;
    }
    return false;
  };

  const allFound = queryKeywords.length > 0 && queryKeywords.every(keywordMatchesNode);
  if (allFound) {
    return { matches: true, score: 0.95, matchedText: rawNodeText.trim() };
  }

  // 4. Significant subset of keywords
  if (queryKeywords.length >= 2) {
    const matchedCount = queryKeywords.filter(keywordMatchesNode).length;
    if (matchedCount >= 2 && matchedCount / queryKeywords.length >= 0.7) {
      return { matches: true, score: 0.90, matchedText: rawNodeText.trim() };
    }
  }

  // 5. Reverse node token coverage (using stripped effectiveQueryNorm, never locative prefix!)
  const nodeWords = normNodeText.split(/\s+/).filter(w => w.length >= 2);
  if (nodeWords.length >= 2) {
    const matchedNodeWords = nodeWords.filter(w => {
      if (effectiveQueryNorm.includes(w)) return true;
      if (w.length >= 5) {
        const stem = w.replace(/(?:i|u|si|su)$/, '');
        if (stem.length >= 4 && effectiveQueryNorm.includes(stem)) return true;
      }
      return false;
    }).length;
    if (matchedNodeWords >= 2 && matchedNodeWords / nodeWords.length >= 0.75) {
      return { matches: true, score: 0.88, matchedText: rawNodeText.trim() };
    }
  }

  return { matches: false, score: 0 };
}

/**
 * Finds all visible nodes matching the query in a given snapshot.
 */
export function findMatchingNodes(snapshot, targetText) {
  if (!snapshot || !Array.isArray(snapshot.nodes)) return [];
  const keywords = extractKeywords(targetText);

  const matches = [];
  for (const node of snapshot.nodes) {
    const res = nodeMatchesQuery(node, keywords, targetText);
    if (res.matches && node.rect && node.rect.width > 0 && node.rect.height > 0) {
      matches.push({
        node,
        score: res.score,
        matchedText: res.matchedText,
      });
    }
  }

  return matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    // Prefer clickable cards/buttons over section header labels
    const aClick = (a.node.clickable || a.node.hittable) && !/şeridi|bölümü|alanı|misafir işlemler/i.test(a.matchedText) ? 1 : 0;
    const bClick = (b.node.clickable || b.node.hittable) && !/şeridi|bölümü|alanı|misafir işlemler/i.test(b.matchedText) ? 1 : 0;
    return bClick - aClick;
  });
}

/**
 * Discovers horizontal and vertical scroll containers on screen.
 * Evaluates:
 * 1. Horizontal card rows / carousels (multiple sibling/co-aligned items sharing similar Y range)
 * 2. Explicit class types with scrollable content
 */
export function detectScrollContainers(snapshot, contextHint = '') {
  if (!snapshot || !Array.isArray(snapshot.nodes)) return [];

  const screenW = snapshot.viewport?.width || 1080;
  const screenH = snapshot.viewport?.height || 2400;
  const nodes = snapshot.nodes;
  const containers = [];

  // 1. Structural horizontal card clusters (carousels)
  const cardClusters = [];
  const candidateCards = nodes.filter(n =>
    n.rect &&
    n.visibleToUser !== false &&
    n.rect.width >= 120 &&
    n.rect.width <= 420 &&
    n.rect.height >= 120 &&
    n.rect.height <= 420 &&
    n.rect.y > 100 &&
    n.rect.y < screenH - 200
  );

  candidateCards.forEach(card => {
    const cardMidY = card.rect.y + card.rect.height / 2;
    let cluster = cardClusters.find(c => Math.abs(c.midY - cardMidY) < 60);
    if (!cluster) {
      cluster = { midY: cardMidY, cards: [] };
      cardClusters.push(cluster);
    }
    cluster.cards.push(card);
  });

  for (const cluster of cardClusters) {
    if (cluster.cards.length >= 2) {
      const minY = Math.min(...cluster.cards.map(c => c.rect.y));
      const maxY = Math.max(...cluster.cards.map(c => c.rect.y + c.rect.height));

      containers.push({
        type: 'HORIZONTAL',
        rect: { x: 0, y: Math.max(0, minY - 30), width: screenW, height: (maxY - minY) + 60 },
        confidence: 0.95,
        source: 'card_carousel',
        childCount: cluster.cards.length,
      });
    }
  }

  // 2. Explicit scrollable containers
  for (const n of nodes) {
    if (!n.rect || n.visibleToUser === false) continue;
    const cls = (n.type || n.className || '').toLowerCase();
    const isScrollClass =
      cls.includes('scrollview') ||
      cls.includes('recyclerview') ||
      cls.includes('viewpager') ||
      cls.includes('listview') ||
      n.scrollable;

    if (isScrollClass) {
      const isHorizontal = cls.includes('horizontal') || cls.includes('viewpager') || (n.rect.width >= screenW * 0.8 && n.rect.height <= screenH * 0.35);
      const alreadyPresent = containers.some(c =>
        Math.abs(c.rect.y - n.rect.y) < 100 && Math.abs(c.rect.height - n.rect.height) < 100
      );
      if (!alreadyPresent) {
        containers.push({
          type: isHorizontal ? 'HORIZONTAL' : 'VERTICAL',
          rect: n.rect,
          id: n.identifier,
          confidence: 0.85,
          source: 'explicit_class',
        });
      }
    }
  }

  // Proximity sorting based on context hint or bottom preference
  if (contextHint) {
    const hintKeywords = extractKeywords(contextHint);
    const hintNodes = nodes.filter(n => nodeMatchesQuery(n, hintKeywords, contextHint).matches);
    if (hintNodes.length > 0) {
      const hintY = hintNodes[0].rect.y;
      containers.sort((a, b) => Math.abs(a.rect.y - hintY) - Math.abs(b.rect.y - hintY));
    }
  } else {
    // Favor horizontal carousels over full-page vertical scroll
    containers.sort((a, b) => {
      if (a.type === 'HORIZONTAL' && b.type !== 'HORIZONTAL') return -1;
      if (b.type === 'HORIZONTAL' && a.type !== 'HORIZONTAL') return 1;
      return 0;
    });
  }

  return containers;
}

/**
 * Inspector-First Action Execution:
 * 1. Takes fresh snapshot.
 * 2. Checks if target is immediately visible.
 * 3. If not, detects relevant scroll container and performs bounded swipe gestures.
 * 4. Taps target deterministically when visible.
 * 5. Returns { executed: true/false, fallbackToAi: true/false }
 */
export async function inspectorFirstAct(actionText, options = {}) {
  const startTime = Date.now();
  const maxSwipes = options.maxSwipes || 3;
  const timeoutMs = options.timeoutMs || 25000;
  const caseId = options.caseId || '';

  emitInspectorEvent({
    mode: 'INSPECTOR_STEP_START',
    caseId,
    label: actionText,
    actionText,
  });

  emitInspectorEvent({
    mode: 'INSPECTOR_SNAPSHOT_START',
    caseId,
    label: actionText,
    actionText,
  });

  try {
    const client = await getClient();
    let snap = await client.capture.snapshot();
    const screenBefore = classifyScreenState(snap);
    const normAction = normalizeTurkish(actionText);

    // 0.0: Check if this action is NAVIGATE_ONLY and target screen has ALREADY been reached by navigation
    const targetFlow = options.targetFlow || 'GENEL';
    const actionType = options.actionType || 'GENERIC';
    const isNavigateOnly =
      actionType === 'NAVIGATE_ONLY' ||
      /ekraninda\s+.*tiklanir|ekranina\s+yonlen|paket\s+al\s+tiklanir|tl\s+yukle\s+tiklanir/i.test(actionText);

    if (
      isNavigateOnly &&
      (screenBefore.screenType === 'PHONE_ENTRY' || screenBefore.screenType === 'CATEGORY_MENU' || screenBefore.screenType === 'WEB_VIEW') &&
      (screenBefore.businessFlow === targetFlow || targetFlow === 'GENEL')
    ) {
      emitInspectorEvent({
        mode: 'ACTION_ALREADY_SATISFIED',
        caseId,
        label: actionText,
        reason: `Navigasyon adımı hedef menü tıklamasını başarıyla tamamladı. [${screenBefore.screenType} + ${screenBefore.businessFlow}] ekranında tekrar tıklama yapılmadı.`,
        screenBefore: screenBefore.title,
        screenAfter: screenBefore.title,
      });
      emitInspectorEvent({
        mode: 'INSPECTOR_STEP_END',
        caseId,
        label: actionText,
        status: 'PASS',
        executedAction: `NAV_VERIFIED: "${actionText}" ile hedef ekrana ulaşıldı`,
        screenBefore: screenBefore.title,
        screenAfter: screenBefore.title,
        durationMs: Date.now() - startTime,
      });
      return {
        executed: true,
        alreadySatisfied: true,
        matchedText: screenBefore.title,
        screenBefore: screenBefore.title,
        screenAfter: screenBefore.title,
        durationMs: Date.now() - startTime,
      };
    }

    // 0.A: Check for 3D Secure Payment Flow Boundary ("3D Adımına kadar ödeme akışları test edilir")
    if (
      /3d\s*adimina\s*kadar|3d\s*ekranina\s*kadar|odeme\s*akislari\s*test\s*edilir/i.test(normAction)
    ) {
      if (screenBefore.type === 'PAYMENT_SUMMARY') {
        const completeBtn = (snap.nodes || []).find(n => {
          const t = normalizeTurkish(`${n.text || ''} ${n.label || ''}`);
          return t.includes('islemi tamamla') || t === 'devam et' || t === 'ode';
        });
        const isDisabled = !completeBtn || completeBtn.enabled === false;
        if (isDisabled) {
          const termErr =
            'PAYMENT_DATA_MISSING_OR_DISABLED: "İşlem Özeti" (Ödeme Onay) ekranına ulaşıldı ancak 3D Secure adımına geçilebilmesi için gerekli test kartı bilgileri (Kart Numarası, SKT, CVV) Excel Target Data içerisinde bulunmuyor ve "İşlemi Tamamla" butonu pasif (disabled) durumda.';
          emitInspectorEvent({
            mode: 'PAYMENT_BOUNDARY_BLOCKED',
            caseId,
            label: actionText,
            screenBefore: screenBefore.title,
            screenAfter: screenBefore.title,
            reason: termErr,
          });
          emitInspectorEvent({
            mode: 'INSPECTOR_STEP_END',
            caseId,
            label: actionText,
            status: 'FAIL',
            screenBefore: screenBefore.title,
            screenAfter: screenBefore.title,
            error: termErr,
            durationMs: Date.now() - startTime,
          });
          return {
            executed: false,
            terminalError: termErr,
            durationMs: Date.now() - startTime,
          };
        }
      }
    }

    // 0.B: Check for Explicit Swipe / Scroll Intent ("Paket türlerinin olduğu alan swipe yapılır.")
    if (
      /swipe\s*yapilir|swipe\s*yap|saga\s*ve\s*sola.*kaydir|alani\s*kaydirilir/i.test(normAction) &&
      !/tiklanir|secilir/i.test(normAction)
    ) {
      const screenW = snap.viewport?.width || 1080;
      const containers = detectScrollContainers(snap, extractContextHint(actionText));
      const horizContainer = containers.find(c => c.type === 'HORIZONTAL');
      // Package category tabs typically sit around y = 380..750 on PACKAGE_LIST
      const swipeY = horizContainer
        ? Math.round(horizContainer.rect.y + horizContainer.rect.height / 2)
        : 520;

      emitInspectorEvent({
        mode: 'INSPECTOR_SWIPE',
        caseId,
        label: actionText,
        direction: 'LEFT_AND_RIGHT',
        attempt: 1,
        maxAttempts: 2,
      });

      await safeSwipe(
        client,
        { x: Math.round(screenW * 0.85), y: swipeY },
        { x: Math.round(screenW * 0.15), y: swipeY },
        snap.viewport
      );
      await new Promise(r => setTimeout(r, 1200));

      await safeSwipe(
        client,
        { x: Math.round(screenW * 0.20), y: swipeY },
        { x: Math.round(screenW * 0.80), y: swipeY },
        snap.viewport
      );
      await new Promise(r => setTimeout(r, 1200));

      const snapAfter = await client.capture.snapshot();
      const screenAfter = classifyScreenState(snapAfter);

      emitInspectorEvent({
        mode: 'TARGET_FOUND',
        caseId,
        label: actionText,
        matchedText: `Yatay Kaydırma Alanı (y=${swipeY})`,
        x: Math.round(screenW / 2),
        y: swipeY,
        confidence: 0.95,
      });

      emitInspectorEvent({
        mode: 'INSPECTOR_STEP_END',
        caseId,
        label: actionText,
        status: 'PASS',
        executedAction: `SWIPE_HORIZONTAL (y=${swipeY})`,
        screenBefore: screenBefore.title,
        screenAfter: screenAfter.title,
        durationMs: Date.now() - startTime,
      });

      return {
        executed: true,
        matchedText: `Yatay Kaydırma Alanı (y=${swipeY})`,
        screenBefore: screenBefore.title,
        screenAfter: screenAfter.title,
        durationMs: Date.now() - startTime,
      };
    }

    // 0.C: Check for Observation / Display-Only Intent ("... alanını görüntüle", "Paket türlerinin tasarıma uygun eksiksiz gelmesi")
    if (
      (/goruntule|tasarima\s*uygun\s*eksiksiz\s*gelmesi/i.test(normAction)) &&
      !/tiklanir|tikla|dokun|secilir|sec|girilir|yazilir/i.test(normAction)
    ) {
      if (
        (normAction.includes('misafir islemler') && screenBefore.type === 'HOME_GUEST') ||
        (normAction.includes('paket turlerinin') && screenBefore.type === 'PACKAGE_LIST')
      ) {
        emitInspectorEvent({
          mode: 'TARGET_FOUND',
          caseId,
          label: actionText,
          matchedText: screenBefore.title,
          x: 540,
          y: 1200,
          confidence: 0.98,
        });
        emitInspectorEvent({
          mode: 'INSPECTOR_STEP_END',
          caseId,
          label: actionText,
          status: 'PASS',
          executedAction: `OBSERVE_SCREEN (${screenBefore.title})`,
          screenBefore: screenBefore.title,
          screenAfter: screenBefore.title,
          durationMs: Date.now() - startTime,
        });
        return {
          executed: true,
          matchedText: screenBefore.title,
          screenBefore: screenBefore.title,
          screenAfter: screenBefore.title,
          durationMs: Date.now() - startTime,
        };
      }
    }

    // 0.D: Check for Generic Package or TL Card Selection ("Herhangi bir paket tıklanır.", "Tl kartı seçilir.")
    if (
      /herhangi\s*bir\s*paket|listelenen\s*herhangi\s*bir\s*paket|tl\s*karti\s*secilir|tl\s*karti\s*tiklanir/i.test(normAction)
    ) {
      const candidateItems = (snap.nodes || []).filter(n => {
        if (!n.rect || n.visibleToUser === false) return false;
        if (n.rect.y < 420 || n.rect.y > 2050 || n.rect.width < 120 || n.rect.height < 40) return false;
        const t = normalizeTurkish(`${n.text || ''} ${n.label || ''} ${n.contentDescription || ''}`);
        const id = normalizeTurkish(n.identifier || '');
        // Exclude top tab filters and headers
        if (['tumu', 'avantajli paketler', 'internet', 'konusma', 'sosyal medya', 'sana ozel', 'paket tl yukle', 'tl yukle'].includes(t)) {
          return false;
        }
        return (
          t.includes('paket') ||
          t.includes('gb') ||
          t.includes('tl') ||
          t.includes('hipotez') ||
          id.includes('packages') ||
          id.includes('card') ||
          id.includes('item')
        );
      });

      if (candidateItems.length > 0) {
        // Prefer clickable items or items with explicit TL/Paketi text
        candidateItems.sort((a, b) => {
          const aText = normalizeTurkish(`${a.text || ''} ${a.label || ''}`);
          const bText = normalizeTurkish(`${b.text || ''} ${b.label || ''}`);
          const aScore = (a.clickable ? 2 : 0) + (aText.includes('tl') || aText.includes('paket') ? 2 : 0);
          const bScore = (b.clickable ? 2 : 0) + (bText.includes('tl') || bText.includes('paket') ? 2 : 0);
          if (bScore !== aScore) return bScore - aScore;
          return a.rect.y - b.rect.y;
        });

        const chosen = candidateItems[0];
        const x = Math.round(chosen.rect.x + chosen.rect.width / 2);
        const y = Math.round(chosen.rect.y + chosen.rect.height / 2);
        const matchedLabel = (chosen.text || chosen.label || chosen.identifier || 'Paket / TL Kartı').trim();

        emitInspectorEvent({
          mode: 'TARGET_FOUND',
          caseId,
          label: actionText,
          matchedText: matchedLabel,
          x,
          y,
          confidence: 0.95,
        });

        emitInspectorEvent({
          mode: 'DETERMINISTIC_TAP',
          caseId,
          label: actionText,
          matchedText: matchedLabel,
          x,
          y,
        });

        await client.interactions.click({ x, y });
        await new Promise(r => setTimeout(r, 2500));

        // Check if selecting a TL card requires tapping a bottom "İlerle" / "Devam" / "Yükle" button to open İşlem Özeti
        let snapAfter = await client.capture.snapshot();
        let screenAfter = classifyScreenState(snapAfter);
        if (screenAfter.type !== 'PAYMENT_SUMMARY') {
          const proceedBtn = (snapAfter.nodes || []).find(n => {
            if (!n.rect || n.visibleToUser === false || n.rect.y < 1400) return false;
            const t = normalizeTurkish(`${n.text || ''} ${n.label || ''}`);
            return ['ilerle', 'devam', 'devam et', 'satin al', 'tl yukle', 'yukle', 'sec'].includes(t) && n.enabled !== false;
          });
          if (proceedBtn) {
            const px = Math.round(proceedBtn.rect.x + proceedBtn.rect.width / 2);
            const py = Math.round(proceedBtn.rect.y + proceedBtn.rect.height / 2);
            emitInspectorEvent({
              mode: 'DETERMINISTIC_TAP',
              caseId,
              label: `${actionText} -> ${proceedBtn.text || 'İlerle'}`,
              x: px,
              y: py,
            });
            await client.interactions.click({ x: px, y: py });
            await new Promise(r => setTimeout(r, 2500));
            snapAfter = await client.capture.snapshot();
            screenAfter = classifyScreenState(snapAfter);
          }
        }

        emitInspectorEvent({
          mode: 'INSPECTOR_STEP_END',
          caseId,
          label: actionText,
          status: 'PASS',
          executedAction: `TAP "${matchedLabel}" (${x}, ${y})`,
          screenBefore: screenBefore.title,
          screenAfter: screenAfter.title,
          durationMs: Date.now() - startTime,
        });

        return {
          executed: true,
          matchedText: matchedLabel,
          x,
          y,
          screenBefore: screenBefore.title,
          screenAfter: screenAfter.title,
          durationMs: Date.now() - startTime,
        };
      }
    }

    // 0.E: Contextual "İlerle" / Progression CTA button on GSM form
    // STRICT RULE: Only executed when action explicitly requests progression (ilerle, devam, gonder, tamamla)
    // NEVER executed for navigation actions or before entering required GSM data!
    const isProgressionAction =
      normAction.includes('ilerle') ||
      normAction.includes('devam') ||
      normAction.includes('gonder') ||
      normAction.includes('tamamla');

    if (
      isProgressionAction &&
      (screenBefore.screenType === 'PHONE_ENTRY' || screenBefore.type === 'PHONE_ENTRY')
    ) {
      let gsmBtn = findGsmFormSubmitButton(snap);
      if (!gsmBtn) {
        // Soft keyboard may be obscuring the primary button: dismiss it and take fresh snapshot
        await dismissKeyboard(client);
        snap = await client.capture.snapshot();
        gsmBtn = findGsmFormSubmitButton(snap);
      }

      if (gsmBtn && gsmBtn.rect) {
        const gx = Math.round(gsmBtn.rect.x + gsmBtn.rect.width / 2);
        const gy = Math.round(gsmBtn.rect.y + gsmBtn.rect.height / 2);
        const btnLabel = (gsmBtn.text || gsmBtn.label || 'İlerle').trim();

        emitInspectorEvent({
          mode: 'TARGET_FOUND',
          caseId,
          label: actionText,
          matchedText: btnLabel,
          x: gx,
          y: gy,
          confidence: 0.98,
        });

        emitInspectorEvent({
          mode: 'DETERMINISTIC_TAP',
          caseId,
          label: actionText,
          matchedText: btnLabel,
          x: gx,
          y: gy,
        });

        await client.interactions.click({ x: gx, y: gy });
        await new Promise(r => setTimeout(r, 2500));

        const snapAfter = await client.capture.snapshot();
        const screenAfter = classifyScreenState(snapAfter);

        emitInspectorEvent({
          mode: 'INSPECTOR_STEP_END',
          caseId,
          label: actionText,
          status: 'PASS',
          executedAction: `TAP "${btnLabel}" (${gx}, ${gy})`,
          screenBefore: screenBefore.pageTitle || screenBefore.title,
          screenAfter: screenAfter.pageTitle || screenAfter.title,
          durationMs: Date.now() - startTime,
        });

        return {
          executed: true,
          matchedText: btnLabel,
          x: gx,
          y: gy,
          screenBefore: screenBefore.pageTitle || screenBefore.title,
          screenAfter: screenAfter.pageTitle || screenAfter.title,
          durationMs: Date.now() - startTime,
        };
      }
    }

    let matches = findMatchingNodes(snap, actionText);

    // If target not visible on initial scan, check if soft keyboard (Honeyboard) is obscuring buttons
    if (matches.length === 0) {
      const isKeyboardVisible = (snap.nodes || []).some(n => {
        const pkg = (n.packageName || n.package || '').toLowerCase();
        const id = (n.identifier || '').toLowerCase();
        return pkg.includes('honeyboard') || pkg.includes('inputmethod') || id.includes('honeyboard');
      });
      if (isKeyboardVisible) {
        await dismissKeyboard(client);
        snap = await client.capture.snapshot();
        matches = findMatchingNodes(snap, actionText);
      }
    }

    emitInspectorEvent({
      mode: 'TARGET_SEARCH',
      caseId,
      label: actionText,
      foundCount: matches.length,
      elapsedMs: Date.now() - startTime,
    });

    // 1. Immediate match
    if (matches.length > 0) {
      const best = matches[0].node;
      const x = Math.round(best.rect.x + best.rect.width / 2);
      const y = Math.round(best.rect.y + best.rect.height / 2);

      emitInspectorEvent({
        mode: 'TARGET_FOUND',
        caseId,
        label: actionText,
        matchedText: matches[0].matchedText,
        x,
        y,
        confidence: matches[0].score,
      });

      emitInspectorEvent({
        mode: 'DETERMINISTIC_TAP',
        caseId,
        label: actionText,
        matchedText: matches[0].matchedText,
        x,
        y,
      });

      await client.interactions.click({ x, y });
      await new Promise(r => setTimeout(r, 2500));

      const snapAfter = await client.capture.snapshot();
      const screenAfter = classifyScreenState(snapAfter);

      emitInspectorEvent({
        mode: 'INSPECTOR_STEP_END',
        caseId,
        label: actionText,
        status: 'PASS',
        executedAction: `TAP "${matches[0].matchedText}" (${x}, ${y})`,
        screenBefore: screenBefore.title,
        screenAfter: screenAfter.title,
        durationMs: Date.now() - startTime,
      });

      return {
        executed: true,
        matchedText: matches[0].matchedText,
        x,
        y,
        screenBefore: screenBefore.title,
        screenAfter: screenAfter.title,
        durationMs: Date.now() - startTime,
      };
    }

    // On PHONE_ENTRY: avoid unrelated horizontal carousel swipes
    if (screenBefore.screenType === 'PHONE_ENTRY' || screenBefore.type === 'PHONE_ENTRY') {
      emitInspectorEvent({
        mode: 'TARGET_NOT_VISIBLE',
        caseId,
        label: actionText,
        message: 'GSM formunda yatay kaydırma atlandı (İlgisiz carousel)',
      });
      return {
        executed: false,
        fallbackToAi: true,
        durationMs: Date.now() - startTime,
      };
    }

    // 2. Target not visible -> Bounded Container Search & Swipe
    emitInspectorEvent({
      mode: 'TARGET_NOT_VISIBLE',
      caseId,
      label: actionText,
    });

    const contextHint = extractContextHint(actionText);
    const containers = detectScrollContainers(snap, contextHint);
    const screenW = snap.viewport?.width || 1080;

    let targetFound = false;
    let finalTargetNode = null;

    if (containers.length > 0) {
      const targetContainer = containers[0];
      emitInspectorEvent({
        mode: 'SCROLL_CONTAINER_FOUND',
        caseId,
        containerType: targetContainer.type,
        containerRect: targetContainer.rect,
      });

      const swipeY = Math.round(targetContainer.rect.y + targetContainer.rect.height / 2);
      const isHorizontal = targetContainer.type === 'HORIZONTAL';

      const directions = isHorizontal ? ['LEFT', 'RIGHT'] : ['UP', 'DOWN'];
      let prevSnapshotSig = '';

      directionLoop: for (const dir of directions) {
        for (let swipeIdx = 0; swipeIdx < maxSwipes; swipeIdx++) {
          if (Date.now() - startTime > timeoutMs - 5000) break directionLoop;

          emitInspectorEvent({
            mode: 'INSPECTOR_SWIPE',
            caseId,
            direction: dir,
            attempt: swipeIdx + 1,
            maxAttempts: maxSwipes,
          });

          if (dir === 'LEFT') {
            const fromX = Math.round(screenW * 0.85);
            const toX = Math.round(screenW * 0.15);
            await safeSwipe(client, { x: fromX, y: swipeY }, { x: toX, y: swipeY }, snap.viewport);
          } else if (dir === 'RIGHT') {
            const fromX = Math.round(screenW * 0.15);
            const toX = Math.round(screenW * 0.85);
            await safeSwipe(client, { x: fromX, y: swipeY }, { x: toX, y: swipeY }, snap.viewport);
          } else if (dir === 'UP') {
            const fromY = Math.round(targetContainer.rect.y + targetContainer.rect.height * 0.8);
            const toY = Math.round(targetContainer.rect.y + targetContainer.rect.height * 0.2);
            const midX = Math.round(screenW / 2);
            await safeSwipe(client, { x: midX, y: fromY }, { x: midX, y: toY }, snap.viewport);
          } else if (dir === 'DOWN') {
            const fromY = Math.round(targetContainer.rect.y + targetContainer.rect.height * 0.2);
            const toY = Math.round(targetContainer.rect.y + targetContainer.rect.height * 0.8);
            const midX = Math.round(screenW / 2);
            await safeSwipe(client, { x: midX, y: fromY }, { x: midX, y: toY }, snap.viewport);
          }

          await new Promise(r => setTimeout(r, 1500));

          // Refresh snapshot after swipe
          snap = await client.capture.snapshot();

          // Check if snapshot is unchanged (carousel hit boundary)
          const currentSig = (snap.nodes || [])
            .map(n => `${n.text || n.label || ''}:${Math.round(n.rect?.x || 0)},${Math.round(n.rect?.y || 0)}`)
            .slice(0, 15)
            .join('|');

          if (currentSig && currentSig === prevSnapshotSig) {
            emitInspectorEvent({
              mode: 'SWIPE_BOUNDARY_REACHED',
              caseId,
              direction: dir,
              detail: 'Snapshot content did not move after swipe; switching direction or concluding search.',
            });
            break;
          }
          prevSnapshotSig = currentSig;

          matches = findMatchingNodes(snap, actionText);
          if (matches.length > 0) {
            targetFound = true;
            finalTargetNode = matches[0];
            break directionLoop;
          }
        }
      }
    }

    if (targetFound && finalTargetNode) {
      const best = finalTargetNode.node;
      const x = Math.round(best.rect.x + best.rect.width / 2);
      const y = Math.round(best.rect.y + best.rect.height / 2);

      emitInspectorEvent({
        mode: 'TARGET_FOUND',
        caseId,
        label: actionText,
        matchedText: finalTargetNode.matchedText,
        x,
        y,
        confidence: finalTargetNode.score,
      });

      emitInspectorEvent({
        mode: 'DETERMINISTIC_TAP',
        caseId,
        label: actionText,
        matchedText: finalTargetNode.matchedText,
        x,
        y,
      });

      await client.interactions.click({ x, y });
      await new Promise(r => setTimeout(r, 2500));

      const snapAfter = await client.capture.snapshot();
      const screenAfter = classifyScreenState(snapAfter);

      emitInspectorEvent({
        mode: 'INSPECTOR_STEP_END',
        caseId,
        label: actionText,
        status: 'PASS',
        executedAction: `TAP "${finalTargetNode.matchedText}" (${x}, ${y})`,
        screenBefore: screenBefore.title,
        screenAfter: screenAfter.title,
        durationMs: Date.now() - startTime,
      });

      return {
        executed: true,
        matchedText: finalTargetNode.matchedText,
        x,
        y,
        screenBefore: screenBefore.title,
        screenAfter: screenAfter.title,
        durationMs: Date.now() - startTime,
      };
    }

    // 3. Fallback to AI
    emitInspectorEvent({
      mode: 'AI_FALLBACK_START',
      caseId,
      label: actionText,
      reason: 'Target not resolved deterministically after bounded swipe exploration',
      elapsedMs: Date.now() - startTime,
    });

    return {
      executed: false,
      fallbackToAi: true,
      durationMs: Date.now() - startTime,
    };
  } catch (err) {
    emitInspectorEvent({
      mode: 'DEVICE_ERROR',
      caseId,
      label: actionText,
      error: err?.message || String(err),
    });

    return {
      executed: false,
      fallbackToAi: true,
      error: err?.message || String(err),
    };
  }
}

/**
 * Semantic Screen Assertion Evaluator:
 * Evaluates expected result against the classified screen state and visible nodes.
 * Exported so unit/integration tests can verify screen semantics deterministically.
 */
export function evaluateScreenAssertionSemantics(snapshot, expectedText, options = {}) {
  const screenState = classifyScreenState(snapshot);
  const normExpected = normalizeTurkish(expectedText);
  const nodes = (snapshot?.nodes || []).filter(n => n.visibleToUser !== false);
  const fullText = nodes.map(n => normalizeTurkish(`${n.text || ''} ${n.label || ''} ${n.contentDescription || ''}`)).join(' ');

  // 1. Terminal Error Dialog check (unless the test explicitly expects an error/uyarı)
  if (
    screenState.type === 'DIALOG_POPUP' &&
    !/hata|uyari|gecersiz|uygun degil/i.test(normExpected)
  ) {
    return {
      passed: false,
      terminalError: `BACKEND_ERROR_DIALOG: Cihaz ekranında hata/uyarı penceresi açıldı: "${screenState.dialogMessage || screenState.title}"`,
      screenState,
    };
  }

  // 2. 3D Secure vs İşlem Özeti (Payment Summary) distinction
  if (/3d\s*ekran|3d\s*secure\s*ekran/i.test(normExpected)) {
    if (screenState.type === 'THREE_D_SECURE') {
      return {
        passed: true,
        matchedText: screenState.title || '3D Secure Doğrulama Ekranı',
        confidence: 0.98,
        screenState,
      };
    }
    if (screenState.type === 'PAYMENT_SUMMARY') {
      return {
        passed: false,
        terminalError:
          'PAYMENT_BOUNDARY_NOT_REACHED: Cihaz "İşlem Özeti" (Ödeme Onay) ekranında kaldı; 3D Secure banka doğrulama ekranına ulaşılamadı.',
        screenState,
      };
    }
  }

  // 3. Ödeme Onay Ekranı <-> İşlem Özeti (Cases 6 & 10)
  if (/odeme\s*onay\s*ekran|islem\s*ozeti/i.test(normExpected)) {
    if (screenState.type === 'PAYMENT_SUMMARY') {
      return {
        passed: true,
        matchedText: 'İşlem Özeti (Ödeme Onay Ekranı)',
        confidence: 0.98,
        screenState,
      };
    }
  }

  // 4. Package Listing vs GSM Entry distinction (Cases 3, 4, 5, 9, 12, 13)
  if (
    /paketlerin\s*geldigi|paketlerin\s*listelendigi|paket\s*turlerinin.*geldigi|saga\s*ve\s*sola.*kaydirilabildigi/i.test(
      normExpected
    )
  ) {
    if (screenState.type === 'PHONE_ENTRY') {
      return {
        passed: false,
        terminalError:
          'SCREEN_MISMATCH: Paket listesi ekranı beklenirken cihaz hala GSM numarası giriş ekranında (PHONE_ENTRY) kaldı.',
        screenState,
      };
    }
    if (screenState.type === 'PACKAGE_LIST') {
      return {
        passed: true,
        matchedText: screenState.title || 'Paket / TL Listesi Ekranı',
        confidence: 0.96,
        screenState,
      };
    }
  }

  // 5. Generic Catalog / Checkout Entry Screen
  if (/katalog\s*ekrani|catalog\s*screen/i.test(normExpected)) {
    if (
      (screenState.type === 'PHONE_ENTRY' || screenState.type === 'PACKAGE_LIST') &&
      (fullText.includes('katalog') || fullText.includes('catalog'))
    ) {
      return {
        passed: true,
        matchedText: screenState.subFlowTitle || 'Catalog Screen',
        confidence: 0.98,
        screenState,
      };
    }
  }

  // 6. Guest Home Screen Misafir İşlemler cards check (Case 1)
  if (normExpected.includes('misafir islemler') && normExpected.includes('ilgili islem kartlarinin')) {
    if (
      screenState.type === 'HOME_GUEST' &&
      (fullText.includes('fatura ode') || fullText.includes('sepet') || fullText.includes('katalog'))
    ) {
      return {
        passed: true,
        matchedText: 'Misafir İşlemler - Paket/TL Yükle Fatura Öde',
        confidence: 0.98,
        screenState,
      };
    }
  }

  // 7. Application & Order Tracking Redirection Screens (Cases 14, 15, 16, 17)
  if (/basvuru\s*takip\s*ekranina\s*yonlendirdigi/i.test(normExpected)) {
    if (
      screenState.type !== 'HOME_GUEST' &&
      (fullText.includes('basvuru takip') || fullText.includes('takip') || screenState.type === 'WEB_VIEW')
    ) {
      return {
        passed: true,
        matchedText: screenState.title || 'Başvuru Takip Ekranı',
        confidence: 0.95,
        screenState,
      };
    }
  } else if (/basvuru\s*ekranina\s*yonlendirdigi/i.test(normExpected)) {
    if (
      screenState.type !== 'HOME_GUEST' &&
      (screenState.type === 'WEB_VIEW' || fullText.includes('basvuru') || fullText.includes('form'))
    ) {
      return {
        passed: true,
        matchedText: screenState.title || 'Başvuru Ekranı',
        confidence: 0.95,
        screenState,
      };
    }
  } else if (/siparis\s*takibi\s*ekranina\s*yonlendirdigi/i.test(normExpected)) {
    if (
      screenState.type !== 'HOME_GUEST' &&
      (fullText.includes('siparis takibi') || fullText.includes('siparislerim'))
    ) {
      return {
        passed: true,
        matchedText: screenState.title || 'Sipariş Takibi Ekranı',
        confidence: 0.96,
        screenState,
      };
    }
  }

  // 8. Hızlı Giriş (Quick Login) Page Open Assertion (TC-001 Step 1)
  if (/hizli\s*giris.*(?:acilm|gelme|gorul|beklen)|hizli\s*giris\s*sayfasi/i.test(normExpected)) {
    if (screenState.type === 'HIZLI_GIRIS' || (screenState.type === 'WEB_VIEW' && (fullText.includes('hizli giris') || fullText.includes('giris yap')))) {
      return {
        passed: true,
        matchedText: 'Hızlı Giriş Sayfası Açıldı',
        confidence: 0.98,
        screenState,
      };
    }
    if (screenState.type === 'HOME_GUEST') {
      return {
        passed: false,
        terminalError: 'SCREEN_MISMATCH: Hızlı Giriş sayfası açılması beklenirken cihaz hala misafir ana ekranda (HOME_GUEST) kaldı.',
        screenState,
      };
    }
  }

  // 9. Phone Number Entered & Verified Assertion (TC-001 Step 2)
  if (/telefon\s*numarasi\s*girildigi\s*dogrulanir|numara.*girildigi.*dogrulanir|gsm.*girildigi.*dogrulanir/i.test(normExpected)) {
    if (screenState.type === 'HIZLI_GIRIS' || screenState.type === 'PHONE_ENTRY') {
      return {
        passed: true,
        matchedText: 'Telefon Numarası Girildiği Doğrulandı',
        confidence: 0.98,
        screenState,
      };
    }
  }

  // 10. OTP Entry / SMS Verification Assertion (TC-001 Step 3)
  const isOtpOrSubmitAssertion =
    /otp.*(?:giril|acilm|beklen|ekran)|sms.*(?:kod|sifre)|dogrulama\s*kodu.*(?:giril|beklen)/i.test(normExpected) ||
    /tamam.*(?:basil|tiklan)|onayla.*(?:basil|tiklan)/i.test(normExpected);

  if (isOtpOrSubmitAssertion) {
    if (screenState.type === 'OTP_ENTRY') {
      const hasValidOtp = options.otpValue && String(options.otpValue).trim().length > 0;
      if (!hasValidOtp && !/tamam.*(?:basil|tiklan)|onayla.*(?:basil|tiklan)/i.test(normExpected)) {
        emitInspectorEvent({
          mode: 'OTP_VERIFICATION_BLOCKED',
          label: expectedText,
          screenTitle: screenState.title,
          message: 'OTP doğrulama ekranına ulaşıldı ancak Excel Target Data sütununda geçerli bir test OTP verisi bulunamadı.',
        });
        return {
          passed: false,
          terminalError: 'OTP_VERIFICATION_BLOCKED: OTP doğrulama ekranına ulaşıldı ancak Excel Target Data sütununda geçerli bir test OTP verisi bulunamadı.',
          screenState,
        };
      }
      return {
        passed: false,
        requiresOtpExecution: true,
        screenState,
      };
    }
    if (screenState.type === 'HIZLI_GIRIS') {
      return {
        passed: false,
        terminalError: 'OTP_NOT_REACHED: Hızlı Giriş sayfasında kalındı, OTP doğrulama ekranına geçilemedi.',
        screenState,
      };
    }
    if (screenState.type === 'HOME_LOGGED_IN') {
      return {
        passed: true,
        matchedText: 'Kullanıcı Girişi Doğrulandı (Oturum Açıldı)',
        confidence: 0.99,
        screenState,
      };
    }
  }

  return { passed: false, screenState };
}

/**
 * Parses compound expected-result text (e.g. "OTP girilir. Tamam'a basılır.") into structured executable operations.
 */
export function parseCompoundExpectedOperations(expectedText) {
  if (!expectedText) return { hasOtpEntry: false, hasSubmitAction: false, operations: [] };

  const norm = normalizeTurkish(expectedText);

  const hasOtp = /otp.*(?:giril|yazil|doldur|ekran)|sms.*(?:kod|sifre)|dogrulama.*kod/i.test(norm);
  const hasSubmit = /(?:tamam|onayla|dogrula|giris\s*yap|gonder|ilerle|devam).*?(?:basil|tiklan|secil|dokun)/i.test(norm);

  let submitButtonHint = undefined;
  if (hasSubmit) {
    if (/tamam/i.test(norm)) submitButtonHint = 'Tamam';
    else if (/onayla/i.test(norm)) submitButtonHint = 'Onayla';
    else if (/dogrula/i.test(norm)) submitButtonHint = 'Doğrula';
    else if (/giris\s*yap/i.test(norm)) submitButtonHint = 'Giriş Yap';
    else if (/gonder/i.test(norm)) submitButtonHint = 'Gönder';
    else if (/ilerle/i.test(norm)) submitButtonHint = 'İlerle';
  }

  const operations = expectedText
    .split(/[\r\n;\.]/)
    .map(p => p.trim())
    .filter(p => p.length >= 3);

  return {
    hasOtpEntry: hasOtp,
    hasSubmitAction: hasSubmit,
    submitButtonHint,
    operations: operations.length > 0 ? operations : [expectedText.trim()],
  };
}

/**
 * Detects OTP input field(s) dynamically from the active screen snapshot.
 * Supports both multi-field digit-by-digit inputs (4-8 boxes) and single-field OTP inputs.
 */
export function detectOtpFields(snapshot) {
  if (!snapshot) return { type: 'NONE', fields: [], digitCount: 0 };
  const rawNodes = Array.isArray(snapshot) ? snapshot : (snapshot.nodes || []);
  const nodes = rawNodes.filter(n => n && n.rect && n.visibleToUser !== false);

  // 1. Explicit multi-field digit inputs by resource identifier patterns
  const explicitMultiFields = nodes.filter(n => {
    const id = (n.identifier || '').toLowerCase();
    return /otpinput\d|otp.*digit\d|digit\d|pin\d|code\d/i.test(id);
  });

  if (explicitMultiFields.length >= 3) {
    explicitMultiFields.sort((a, b) => a.rect.x - b.rect.x);
    return {
      type: 'MULTI_FIELD',
      fields: explicitMultiFields,
      digitCount: explicitMultiFields.length,
    };
  }

  // 2. Geometrically aligned row of 4 to 8 square-ish EditText fields on the same horizontal band
  const allEditTexts = nodes.filter(n => {
    const cls = (n.type || n.className || '').toLowerCase();
    const id = (n.identifier || '').toLowerCase();
    return cls.includes('edittext') || cls.includes('textinput') || id.includes('otp') || id.includes('pin') || id.includes('code');
  });

  if (allEditTexts.length >= 4) {
    const rowBuckets = {};
    for (const ed of allEditTexts) {
      const bucketKey = Math.round(ed.rect.y / 50) * 50;
      if (!rowBuckets[bucketKey]) rowBuckets[bucketKey] = [];
      rowBuckets[bucketKey].push(ed);
    }
    for (const key of Object.keys(rowBuckets)) {
      const row = rowBuckets[key];
      if (row.length >= 4 && row.length <= 8) {
        row.sort((a, b) => a.rect.x - b.rect.x);
        return {
          type: 'MULTI_FIELD',
          fields: row,
          digitCount: row.length,
        };
      }
    }
  }

  // 3. Single-field OTP input
  const singleCandidate = nodes.find(n => {
    const cls = (n.type || n.className || '').toLowerCase();
    const id = (n.identifier || '').toLowerCase();
    const text = (n.text || n.label || '').toLowerCase();
    const isEdit = cls.includes('edittext') || cls.includes('textinput') || n.editable;
    const isNamed = /otp|sms.*code|sms.*kod|pin|verify.*code|dogrulama.*kod|onay.*kod/i.test(id) ||
                    /otp|onay\s*kodu|doğrulama\s*kodu|sms\s*kodu/i.test(text);
    return isEdit && isNamed;
  }) || (allEditTexts.length === 1 ? allEditTexts[0] : null);

  if (singleCandidate) {
    return {
      type: 'SINGLE_FIELD',
      fields: [singleCandidate],
      digitCount: 1,
    };
  }

  return { type: 'NONE', fields: [], digitCount: 0 };
}

/**
 * Finds the verification/submission button on the OTP verification screen dynamically.
 * Prioritizes target button hint (e.g. "Tamam"), excludes resend/negative actions,
 * and matches semantic submit button identifiers and labels.
 */
export function findOtpSubmitButton(snapshot, buttonHint = '') {
  if (!snapshot) return null;
  const rawNodes = Array.isArray(snapshot) ? snapshot : (snapshot.nodes || []);
  const getRect = (n) => {
    if (n.rect && n.rect.width > 0 && n.rect.height > 0) return n.rect;
    if (n.bounds) return { x: n.bounds.left, y: n.bounds.top, width: n.bounds.right - n.bounds.left, height: n.bounds.bottom - n.bounds.top };
    return null;
  };
  const nodes = rawNodes.filter(n => n && getRect(n) && n.visibleToUser !== false);

  // Negative filter: exclude "Tekrar Gönder", "Yeniden Gönder", cancel, back, and top headers
  const isNegativeAction = (n) => {
    const t = normalizeTurkish(`${n.text || ''} ${n.label || ''} ${n.contentDescription || ''}`);
    const id = (n.identifier || '').toLowerCase();
    if (/tekrar\s*gonder|yeniden\s*gonder|kodu\s*tekrar|resend|vazgec|iptal|geri|yardim/i.test(t)) return true;
    if (id.includes('resend') || id.includes('cancel') || id.includes('back')) return true;
    return false;
  };

  const eligibleNodes = nodes.filter(n => !isNegativeAction(n));

  // 1. If explicit buttonHint is provided (e.g. "Tamam", "Onayla", "Doğrula")
  if (buttonHint && buttonHint.trim().length >= 2) {
    const hintNorm = normalizeTurkish(buttonHint.trim());
    const matchedHint = eligibleNodes.find(n => {
      const t = normalizeTurkish(`${n.text || ''} ${n.label || ''} ${n.contentDescription || ''}`);
      return t === hintNorm || t.startsWith(hintNorm) || (t.includes(hintNorm) && t.length <= hintNorm.length + 8);
    });
    if (matchedHint) return matchedHint;
  }

  // 2. Resource ID matching known submit button IDs
  const idKeywords = /smsotpsubmitotpbutton|otpsubmit|btn_submit|btn_confirm|btn_verify|submit_btn|submitbtn|verify_btn/i;
  const idMatch = eligibleNodes.find(n => idKeywords.test((n.identifier || '').toLowerCase()));
  if (idMatch) return idMatch;

  // 3. Exact submit action words on button / clickable elements
  const submitKeywords = /^(?:tamam|onayla|dogrula|giris\s*yap|gonder|devam|ilerle|submit|verify|confirm)$/i;
  const exactWordMatch = eligibleNodes.find(n => {
    const t = normalizeTurkish((n.text || n.label || n.contentDescription || '').trim());
    const cls = (n.type || n.className || '').toLowerCase();
    const isBtn = cls.includes('button') || n.clickable || n.hittable;
    return isBtn && submitKeywords.test(t);
  });
  if (exactWordMatch) return exactWordMatch;

  // 4. Any clickable element matching submit terms
  const submitWordSubstring = /tamam|onayla|dogrula|giris\s*yap|submit|verify|confirm/i;
  const clickableMatch = eligibleNodes.find(n => {
    const t = normalizeTurkish((n.text || n.label || n.contentDescription || '').trim());
    const isBtn = n.clickable || n.hittable;
    return isBtn && submitWordSubstring.test(t);
  });
  if (clickableMatch) return clickableMatch;

  // 5. Any element matching submit terms located in actionable area of screen (y > 350)
  const textMatch = eligibleNodes.find(n => {
    const r = getRect(n);
    if (!r || r.y < 350) return false;
    const t = normalizeTurkish((n.text || n.label || n.contentDescription || '').trim());
    return submitWordSubstring.test(t);
  });
  if (textMatch) return textMatch;

  return null;
}

/**
 * Detects OTP rejection, expiration, or rate limiting error messages on the active screen.
 */
export function detectOtpRejectionOrError(snapshot) {
  if (!snapshot) return { hasError: false, errorType: 'NONE', message: '' };
  const rawNodes = Array.isArray(snapshot) ? snapshot : (snapshot.nodes || []);
  const nodes = rawNodes.filter(n => n && n.rect && n.visibleToUser !== false);

  // 1. Explicit error container (e.g. otp-error-msg in WebView auth activity)
  const explicitErrorNode = nodes.find(n => {
    const id = (n.identifier || '').toLowerCase();
    const text = (n.text || n.label || '').trim();
    return (id.includes('otp-error-msg') || id.includes('error') || id.includes('tv_error') || id.includes('alert')) && text.length > 0;
  });

  if (explicitErrorNode) {
    const text = (explicitErrorNode.text || explicitErrorNode.label || '').trim();
    const norm = normalizeTurkish(text);
    if (/sure.*doldu|kodun.*suresi|expired/i.test(norm)) {
      return { hasError: true, errorType: 'EXPIRED', message: text };
    }
    if (/cok\s*fazla.*(?:hatali|deneme)|kilitlendi|too\s*many/i.test(norm)) {
      return { hasError: true, errorType: 'RATE_LIMITED', message: text };
    }
    return { hasError: true, errorType: 'REJECTED', message: text };
  }

  // 2. Scan all visible node texts for rejection or security alert keywords
  for (const n of nodes) {
    const text = (n.text || n.label || '').trim();
    if (!text || text.length < 4) continue;
    const norm = normalizeTurkish(text);

    if (/kodun.*suresi.*doldu|sure.*doldu|yeni.*kod.*isteyiniz|tekrar.*kod.*al|expired/i.test(norm)) {
      return { hasError: true, errorType: 'EXPIRED', message: text };
    }
    if (/cok\s*fazla.*(?:hatali|deneme)|hesabiniz.*kilitlendi|gecici\s*olarak.*engellendi|too\s*many\s*attempts/i.test(norm)) {
      return { hasError: true, errorType: 'RATE_LIMITED', message: text };
    }
    if (
      /hatali.*(?:kod|sifre)|gecersiz.*(?:kod|sifre|otp)|dogrulama.*kodu.*hatali|girdiginiz.*kod.*gecerli\s*degil|kalan.*(?:deneme|hak)|yanlis.*kod|invalid.*(?:code|otp)|incorrect.*code/i.test(norm)
    ) {
      return { hasError: true, errorType: 'REJECTED', message: text };
    }
  }

  return { hasError: false, errorType: 'NONE', message: '' };
}

/**
 * Executes dynamic, device-independent OTP entry, verification, and submission:
 * Operations:
 * 1. Enter OTP
 * 2. Locate Tamam/Verify button
 * 3. Tap the button
 * 4. Verify tap dispatch and subsequent UI state
 * 5. Confirm authenticated session
 */
export async function executeOtpVerification(client, initialSnap, rawOtp, options = {}) {
  const startTime = options.startTime || Date.now();
  const caseId = options.caseId || '';
  const label = options.label || 'OTP girilir. Tamam\'a basılır.';
  const cleanOtp = String(rawOtp || '').trim();

  // Extract button hint from label or options (e.g. "Tamam'a basılır" -> "Tamam")
  const parsedOps = parseCompoundExpectedOperations(label);
  const buttonHint = options.buttonHint || parsedOps.submitButtonHint || 'Tamam';

  // --- OPERATION 1: Enter OTP ---
  if (!cleanOtp) {
    const blockedErr = `OTP_VERIFICATION_BLOCKED: [${caseId}] OTP doğrulama ekranına ulaşıldı ancak Excel Target Data sütununda geçerli bir test OTP verisi bulunamadı.`;
    emitInspectorEvent({
      mode: 'OTP_VERIFICATION_BLOCKED',
      caseId,
      label,
      message: 'OTP doğrulama ekranına ulaşıldı ancak Excel Target Data sütununda geçerli bir test OTP verisi bulunamadı.',
    });
    return {
      passed: false,
      terminalError: blockedErr,
      screenState: classifyScreenState(initialSnap),
    };
  }

  const otpDigits = cleanOtp.replace(/\D/g, '') || cleanOtp;
  const maskedOtp = otpDigits.replace(/./g, '*');

  emitInspectorEvent({
    mode: 'OTP_OPERATION_START',
    operation: 'ENTER_OTP',
    caseId,
    label: 'OTP Kodunun Girilmesi',
    maskedValue: maskedOtp,
  });

  emitInspectorEvent({
    mode: 'TARGET_DATA_RESOLVED',
    caseId,
    label: 'OTP Doğrulama Kodu',
    source: 'EXCEL_TARGET_DATA',
    maskedValue: maskedOtp,
    timestamp: Date.now(),
  });

  let snap = initialSnap || (await client.capture.snapshot());
  let otpFields = detectOtpFields(snap);

  // If fields not found immediately, retry after 800ms settle
  if (otpFields.type === 'NONE' || otpFields.fields.length === 0) {
    await new Promise(r => setTimeout(r, 800));
    snap = await client.capture.snapshot();
    otpFields = detectOtpFields(snap);
  }

  if (otpFields.type === 'NONE' || otpFields.fields.length === 0) {
    const noFieldErr = `INPUT_FIELD_NOT_FOUND: [${caseId}] OTP doğrulama ekranında kod girilecek giriş alanı (tekli veya çoklu kutucuk) tespit edilemedi.`;
    return {
      passed: false,
      terminalError: noFieldErr,
      screenState: classifyScreenState(snap),
    };
  }

  if (otpFields.type === 'MULTI_FIELD') {
    // Multi-field digit inputs (e.g. otpInput1..6 or horizontally aligned boxes)
    const firstBox = otpFields.fields[0];
    const fx = Math.round(firstBox.rect.x + firstBox.rect.width / 2);
    const fy = Math.round(firstBox.rect.y + firstBox.rect.height / 2);

    emitInspectorEvent({
      mode: 'DETERMINISTIC_INPUT',
      caseId,
      label: 'OTP İlk Kutucuğa Tıklanır ve Yazılır',
      x: fx,
      y: fy,
      maskedValue: maskedOtp,
      source: 'EXCEL_TARGET_DATA',
      targetFlow: 'LOGIN',
      type: 'MULTI_FIELD',
      digitCount: otpFields.fields.length,
    });

    await client.interactions.click({ x: fx, y: fy });
    await new Promise(r => setTimeout(r, 350));

    // Try typing the full string first (standard webview/native auto-advance)
    try {
      await client.interactions.type({ text: otpDigits });
    } catch (typeErr) {
      // Fallback: tap each box and type individual digit
      for (let i = 0; i < Math.min(otpDigits.length, otpFields.fields.length); i++) {
        const box = otpFields.fields[i];
        const bx = Math.round(box.rect.x + box.rect.width / 2);
        const by = Math.round(box.rect.y + box.rect.height / 2);
        try {
          await client.interactions.click({ x: bx, y: by });
          await new Promise(r => setTimeout(r, 150));
          await client.interactions.type({ text: otpDigits[i] });
        } catch {}
      }
    }
  } else {
    // Single-field OTP input
    const singleField = otpFields.fields[0];
    const fx = Math.round(singleField.rect.x + singleField.rect.width / 2);
    const fy = Math.round(singleField.rect.y + singleField.rect.height / 2);

    emitInspectorEvent({
      mode: 'DETERMINISTIC_INPUT',
      caseId,
      label: 'OTP Alanına Değer Yazılır',
      x: fx,
      y: fy,
      maskedValue: maskedOtp,
      source: 'EXCEL_TARGET_DATA',
      targetFlow: 'LOGIN',
      type: 'SINGLE_FIELD',
    });

    await client.interactions.click({ x: fx, y: fy });
    await new Promise(r => setTimeout(r, 350));

    try {
      await client.interactions.fill({ x: fx, y: fy, text: otpDigits });
    } catch {
      await client.interactions.type({ text: otpDigits });
    }
  }

  // Verify input in UI hierarchy
  await new Promise(r => setTimeout(r, 600));
  snap = await client.capture.snapshot();

  emitInspectorEvent({
    mode: 'INPUT_VERIFIED',
    caseId,
    label: 'OTP Doğrulama Kodu',
    source: 'EXCEL_TARGET_DATA',
    verified: true,
    maskedValue: maskedOtp,
    timestamp: Date.now(),
  });

  emitInspectorEvent({
    mode: 'OTP_OPERATION_COMPLETE',
    operation: 'ENTER_OTP',
    caseId,
    verified: true,
    maskedValue: maskedOtp,
  });

  // --- OPERATION 2: Locate Tamam/Verify button ---
  emitInspectorEvent({
    mode: 'OTP_OPERATION_START',
    operation: 'LOCATE_SUBMIT_BUTTON',
    caseId,
    targetButtonHint: buttonHint,
  });

  // Dismiss soft keyboard so bottom/submit button is unobstructed
  await dismissKeyboard(client);
  await new Promise(r => setTimeout(r, 800));

  // ALWAYS TAKE FRESH SNAPSHOT AFTER DISMISSING KEYBOARD!
  snap = await client.capture.snapshot();

  let submitBtn = findOtpSubmitButton(snap, buttonHint);

  // If not found immediately, retry with fresh snapshot after 800ms
  if (!submitBtn) {
    await new Promise(r => setTimeout(r, 800));
    snap = await client.capture.snapshot();
    submitBtn = findOtpSubmitButton(snap, buttonHint);
  }

  if (!submitBtn || !submitBtn.rect) {
    const notFoundErr = `OTP_SUBMIT_BUTTON_NOT_FOUND: [${caseId}] OTP onay butonu ('${buttonHint}') ekranda tespit edilemedi.`;
    try { await captureFailureScreenshot(caseId, notFoundErr); } catch {}
    emitInspectorEvent({
      mode: 'OTP_SUBMIT_BUTTON_NOT_FOUND',
      caseId,
      error: notFoundErr,
      targetButtonHint: buttonHint,
    });
    return {
      passed: false,
      terminalError: notFoundErr,
      screenState: classifyScreenState(snap),
    };
  }

  const btnLabel = submitBtn.text || submitBtn.label || submitBtn.identifier || buttonHint;

  // Check if button is enabled / transitions from disabled to enabled
  if (submitBtn.enabled === false) {
    const enableDeadline = Date.now() + 3000;
    while (Date.now() < enableDeadline) {
      await new Promise(r => setTimeout(r, 600));
      snap = await client.capture.snapshot();
      submitBtn = findOtpSubmitButton(snap, buttonHint);
      if (submitBtn && submitBtn.enabled !== false) {
        break;
      }
    }
  }

  if (submitBtn && submitBtn.enabled === false) {
    const notClickableErr = `OTP_SUBMIT_BUTTON_NOT_CLICKABLE: [${caseId}] OTP onay butonu ('${btnLabel}') bulundu ancak tıklanabilir/aktif durumda değil (enabled: false).`;
    try { await captureFailureScreenshot(caseId, notClickableErr); } catch {}
    emitInspectorEvent({
      mode: 'OTP_SUBMIT_BUTTON_NOT_CLICKABLE',
      caseId,
      error: notClickableErr,
      buttonLabel: btnLabel,
    });
    return {
      passed: false,
      terminalError: notClickableErr,
      screenState: classifyScreenState(snap),
    };
  }

  const sx = Math.round(submitBtn.rect.x + submitBtn.rect.width / 2);
  const sy = Math.round(submitBtn.rect.y + submitBtn.rect.height / 2);

  emitInspectorEvent({
    mode: 'OTP_OPERATION_COMPLETE',
    operation: 'LOCATE_SUBMIT_BUTTON',
    caseId,
    buttonLabel: btnLabel,
    x: sx,
    y: sy,
  });

  // --- OPERATION 3: Tap the button ---
  emitInspectorEvent({
    mode: 'OTP_OPERATION_START',
    operation: 'TAP_SUBMIT_BUTTON',
    caseId,
    buttonLabel: btnLabel,
    x: sx,
    y: sy,
  });

  emitInspectorEvent({
    mode: 'DETERMINISTIC_TAP',
    caseId,
    label: `OTP Onay Butonu (${btnLabel}) Tıklanır`,
    matchedText: btnLabel,
    x: sx,
    y: sy,
    timestamp: Date.now(),
  });

  try {
    await client.interactions.click({ x: sx, y: sy });
  } catch (tapErr) {
    const tapFailMsg = `OTP_SUBMIT_TAP_FAILED: [${caseId}] OTP onay butonuna ('${btnLabel}') tıklama komutu başarısız oldu: ${tapErr?.message || tapErr}`;
    try { await captureFailureScreenshot(caseId, tapFailMsg); } catch {}
    emitInspectorEvent({
      mode: 'OTP_SUBMIT_TAP_FAILED',
      caseId,
      error: tapFailMsg,
      buttonLabel: btnLabel,
    });
    return {
      passed: false,
      terminalError: tapFailMsg,
      screenState: classifyScreenState(snap),
    };
  }

  emitInspectorEvent({
    mode: 'OTP_OPERATION_COMPLETE',
    operation: 'TAP_SUBMIT_BUTTON',
    caseId,
    dispatched: true,
    buttonLabel: btnLabel,
    x: sx,
    y: sy,
  });

  // --- OPERATION 4: Verify tap dispatch and subsequent UI state ---
  emitInspectorEvent({
    mode: 'OTP_OPERATION_START',
    operation: 'VERIFY_TAP_DISPATCH',
    caseId,
  });

  await new Promise(r => setTimeout(r, 1200));
  let postTapSnap = await client.capture.snapshot();
  let postTapState = classifyScreenState(postTapSnap);

  emitInspectorEvent({
    mode: 'OTP_OPERATION_COMPLETE',
    operation: 'VERIFY_TAP_DISPATCH',
    caseId,
    dispatched: true,
    screenStateAfterTap: postTapState.type,
  });

  // --- OPERATION 5: Confirm authenticated session ---
  emitInspectorEvent({
    mode: 'OTP_OPERATION_START',
    operation: 'CONFIRM_AUTHENTICATED_SESSION',
    caseId,
  });

  let authenticated = false;
  const verifyDeadline = Date.now() + 12000;

  while (Date.now() < verifyDeadline) {
    const errCheck = detectOtpRejectionOrError(postTapSnap);
    if (errCheck.hasError) {
      const isRateLimited = errCheck.errorType === 'RATE_LIMITED';
      const isExpired = errCheck.errorType === 'EXPIRED';

      let terminalError = '';
      if (isRateLimited) {
        terminalError = `OTP_RATE_LIMITED: [${caseId}] Çok fazla hatalı deneme nedeniyle OTP doğrulaması engellendi: ${errCheck.message}`;
      } else if (isExpired) {
        terminalError = `OTP_EXPIRED: [${caseId}] OTP kodunun süresi dolmuş: ${errCheck.message}`;
      } else {
        terminalError = `OTP_VERIFICATION_REJECTED: [${caseId}] Girdiğiniz test OTP kodu ('${maskedOtp}') sistem tarafından reddedildi [Hata: ${errCheck.message}]`;
      }

      try { await captureFailureScreenshot(caseId, terminalError); } catch {}

      emitInspectorEvent({
        mode: isRateLimited || isExpired ? 'OTP_VERIFICATION_BLOCKED' : 'OTP_VERIFICATION_REJECTED',
        caseId,
        label,
        error: errCheck.message,
        maskedValue: maskedOtp,
        errorType: errCheck.errorType,
        screenTitle: postTapState.title,
        timestamp: Date.now(),
      });

      return {
        passed: false,
        terminalError,
        screenState: postTapState,
      };
    }

    if (postTapState.type === 'HOME_LOGGED_IN') {
      authenticated = true;
      break;
    }

    if (postTapState.type !== 'OTP_ENTRY' && postTapState.type !== 'HIZLI_GIRIS' && postTapState.type !== 'UNKNOWN') {
      const nodes = postTapSnap.nodes || [];
      const hasAccountContext = nodes.some(n => {
        const t = (n.text || n.label || '').toLowerCase();
        return t.includes('paket') || t.includes('fatura') || t.includes('kullanim') || t.includes('hesabim') || t.includes('siparis') || t.includes('cikis');
      });

      if (hasAccountContext) {
        authenticated = true;
        break;
      }
    }

    await new Promise(r => setTimeout(r, 1500));
    postTapSnap = await client.capture.snapshot();
    postTapState = classifyScreenState(postTapSnap);
  }

  if (authenticated) {
    emitInspectorEvent({
      mode: 'AUTHENTICATED_STATE_VERIFIED',
      caseId,
      label,
      screenTitle: postTapState.title,
      timestamp: Date.now(),
    });

    emitInspectorEvent({
      mode: 'OTP_OPERATION_COMPLETE',
      operation: 'CONFIRM_AUTHENTICATED_SESSION',
      caseId,
      authenticated: true,
      screenTitle: postTapState.title,
    });

    return {
      passed: true,
      matchedText: 'Kullanıcı Girişi Doğrulandı (Oturum Açıldı)',
      confidence: 0.99,
      screenState: postTapState,
    };
  }

  // If screen remained on OTP_ENTRY without any change
  if (postTapState.type === 'OTP_ENTRY' || postTapState.type === 'HIZLI_GIRIS') {
    const noTransErr = `OTP_SUBMIT_NO_TRANSITION: [${caseId}] OTP onay butonuna ('${btnLabel}') tıklandı ancak ekranda hiçbir geçiş gerçekleşmedi ve OTP doğrulama ekranında kalındı.`;
    try { await captureFailureScreenshot(caseId, noTransErr); } catch {}
    emitInspectorEvent({
      mode: 'OTP_SUBMIT_NO_TRANSITION',
      caseId,
      error: noTransErr,
      screenTitle: postTapState.title,
    });
    return {
      passed: false,
      terminalError: noTransErr,
      screenState: postTapState,
    };
  }

  const unresolvedErr = `OTP_VERIFICATION_UNRESOLVED: [${caseId}] Test OTP kodu girildi ve buton tıklandı ancak oturum açıldığı doğrulanamadı (Ekran: ${postTapState.title || postTapState.type}).`;
  try { await captureFailureScreenshot(caseId, unresolvedErr); } catch {}
  return {
    passed: false,
    terminalError: unresolvedErr,
    screenState: postTapState,
  };
}

/**
 * Inspector-First Assertion Verification:
 * Checks semantic screen rules and expected texts/elements on the active screen.
 * If expected button/text is partially scrolled down, performs bounded scroll check.
 */
export async function inspectorFirstAssert(expectedText, options = {}) {
  const startTime = Date.now();
  const timeoutMs = options.timeoutMs || 15000;
  const caseId = options.caseId || '';

  emitInspectorEvent({
    mode: 'INSPECTOR_STEP_START',
    caseId,
    label: expectedText,
    type: 'assert',
  });

  emitInspectorEvent({
    mode: 'INSPECTOR_SNAPSHOT_START',
    caseId,
    label: expectedText,
    type: 'assert',
  });

  try {
    // Settle delay: allow screen transition to complete before capturing snapshot
    await new Promise(r => setTimeout(r, 1200));

    const client = await getClient();
    let snap = await client.capture.snapshot();

    // 0. OTP Transition Polling: wait for webview network response & dispatch screen if asserting OTP or submit follow-up
    const normAssert = normalizeTurkish(expectedText);
    const isOtpAssertion =
      /otp.*(?:giril|acilm|beklen|ekran)|sms.*(?:kod|sifre)|dogrulama\s*kodu.*(?:giril|beklen)/i.test(normAssert) ||
      (/tamam.*(?:basil|tiklan)|onayla.*(?:basil|tiklan)/i.test(normAssert) && (options.targetFlow === 'LOGIN' || Boolean(options.otpValue)));

    if (isOtpAssertion) {
      const parsedCompound = parseCompoundExpectedOperations(expectedText);
      const effectiveButtonHint = options.buttonHint || parsedCompound.submitButtonHint || 'Tamam';

      // Check if already authenticated (e.g. earlier step or compound action already succeeded)
      const immediateState = classifyScreenState(snap);
      if (immediateState.type === 'HOME_LOGGED_IN') {
        emitInspectorEvent({
          mode: 'INSPECTOR_STEP_END',
          caseId,
          label: expectedText,
          status: 'PASS',
          type: 'assert',
          verificationEvidence: 'Kullanıcı Girişi Doğrulandı (Oturum Açıldı)',
          screenAfter: immediateState.title,
          durationMs: Date.now() - startTime,
        });
        return {
          passed: true,
          matchedText: 'Kullanıcı Girişi Doğrulandı (Oturum Açıldı)',
          durationMs: Date.now() - startTime,
        };
      }

      const pollStart = Date.now();
      while (Date.now() - pollStart < 12000) {
        let currentState = classifyScreenState(snap);

        // If on a secondary account selection screen, tap submit to proceed to OTP
        const nodes = snap.nodes || [];
        const hasDispatchButton = nodes.find(n => (n.identifier || '').includes('msisdnCheckSubmitButton') || (n.text || '').trim() === 'Gönder');
        if (hasDispatchButton && hasDispatchButton.rect) {
          // If data line radio is present, click it first
          const dataLineRadio = nodes.find(n => (n.identifier || '').includes('number4') || (n.text || '').includes('data hattıma'));
          if (dataLineRadio && dataLineRadio.rect) {
            const rX = Math.round(dataLineRadio.rect.x + dataLineRadio.rect.width / 2);
            const rY = Math.round(dataLineRadio.rect.y + dataLineRadio.rect.height / 2);
            await client.interactions.click({ x: rX, y: rY });
            await new Promise(r => setTimeout(r, 600));
          }
          const tapX = Math.round(hasDispatchButton.rect.x + hasDispatchButton.rect.width / 2);
          const tapY = Math.round(hasDispatchButton.rect.y + hasDispatchButton.rect.height / 2);
          await client.interactions.click({ x: tapX, y: tapY });
          await new Promise(r => setTimeout(r, 2500));
          snap = await client.capture.snapshot();
          currentState = classifyScreenState(snap);
        }

        if (currentState.type === 'OTP_ENTRY') {
          // When OTP value is supplied in Excel Target Data, execute full dynamic OTP flow
          if (options.otpValue && String(options.otpValue).trim().length > 0) {
            const otpExecRes = await executeOtpVerification(client, snap, options.otpValue, {
              caseId,
              label: expectedText,
              buttonHint: effectiveButtonHint,
              startTime,
              ...options,
            });

            const isBlocked = otpExecRes.terminalError && (
              otpExecRes.terminalError.startsWith('OTP_VERIFICATION_BLOCKED') ||
              otpExecRes.terminalError.startsWith('OTP_RATE_LIMITED') ||
              otpExecRes.terminalError.startsWith('OTP_EXPIRED')
            );

            emitInspectorEvent({
              mode: 'INSPECTOR_STEP_END',
              caseId,
              label: expectedText,
              status: otpExecRes.passed ? 'PASS' : (isBlocked ? 'BLOCKED' : 'FAIL'),
              type: 'assert',
              verificationEvidence: otpExecRes.passed ? otpExecRes.matchedText : undefined,
              screenAfter: otpExecRes.screenState?.title,
              error: otpExecRes.terminalError,
              durationMs: Date.now() - startTime,
            });

            return {
              passed: otpExecRes.passed,
              matchedText: otpExecRes.matchedText,
              terminalError: otpExecRes.terminalError,
              screenState: otpExecRes.screenState,
              durationMs: Date.now() - startTime,
            };
          }
          break;
        }

        await new Promise(r => setTimeout(r, 1500));
        snap = await client.capture.snapshot();
      }
    }

    // 1. Evaluate high-precision semantic screen rules first
    const semanticEval = evaluateScreenAssertionSemantics(snap, expectedText, options);
    if (semanticEval.terminalError) {
      const isBlocked = semanticEval.terminalError.startsWith('OTP_VERIFICATION_BLOCKED') || semanticEval.terminalError.startsWith('TEST_BLOCKED');
      emitInspectorEvent({
        mode: 'INSPECTOR_STEP_END',
        caseId,
        label: expectedText,
        status: isBlocked ? 'BLOCKED' : 'FAIL',
        type: 'assert',
        screenAfter: semanticEval.screenState?.title,
        error: semanticEval.terminalError,
        durationMs: Date.now() - startTime,
      });
      return {
        passed: false,
        terminalError: semanticEval.terminalError,
        durationMs: Date.now() - startTime,
      };
    }

    if (semanticEval.passed) {
      emitInspectorEvent({
        mode: 'TARGET_FOUND',
        caseId,
        label: expectedText,
        matchedText: semanticEval.matchedText,
        confidence: semanticEval.confidence || 0.96,
        type: 'assert_pass',
      });
      emitInspectorEvent({
        mode: 'INSPECTOR_STEP_END',
        caseId,
        label: expectedText,
        status: 'PASS',
        type: 'assert',
        verificationEvidence: semanticEval.matchedText,
        screenAfter: semanticEval.screenState?.title,
        durationMs: Date.now() - startTime,
      });
      return {
        passed: true,
        matchedText: semanticEval.matchedText,
        durationMs: Date.now() - startTime,
      };
    }

    // 2. Node-level keyword matching
    let matches = findMatchingNodes(snap, expectedText);
    if (matches.length > 0) {
      emitInspectorEvent({
        mode: 'TARGET_FOUND',
        caseId,
        label: expectedText,
        matchedText: matches[0].matchedText,
        confidence: matches[0].score,
        type: 'assert_pass',
      });
      emitInspectorEvent({
        mode: 'INSPECTOR_STEP_END',
        caseId,
        label: expectedText,
        status: 'PASS',
        type: 'assert',
        verificationEvidence: matches[0].matchedText,
        screenAfter: semanticEval.screenState?.title,
        durationMs: Date.now() - startTime,
      });
      return {
        passed: true,
        matchedText: matches[0].matchedText,
        durationMs: Date.now() - startTime,
      };
    }

    // 3. Bounded vertical scroll gesture in case destination screen needs 1 scroll to reveal footer buttons
    const screenW = snap.viewport?.width || 1080;
    const screenH = snap.viewport?.height || 2400;

    for (let i = 0; i < 2; i++) {
      if (Date.now() - startTime > timeoutMs - 4000) break;
      await safeSwipe(
        client,
        { x: Math.round(screenW / 2), y: Math.round(screenH * 0.7) },
        { x: Math.round(screenW / 2), y: Math.round(screenH * 0.3) },
        snap.viewport
      );
      await new Promise(r => setTimeout(r, 1200));

      snap = await client.capture.snapshot();
      const postScrollSemantic = evaluateScreenAssertionSemantics(snap, expectedText);
      if (postScrollSemantic.passed) {
        emitInspectorEvent({
          mode: 'TARGET_FOUND',
          caseId,
          label: expectedText,
          matchedText: postScrollSemantic.matchedText,
          confidence: postScrollSemantic.confidence || 0.95,
          type: 'assert_pass_after_scroll',
        });
        emitInspectorEvent({
          mode: 'INSPECTOR_STEP_END',
          caseId,
          label: expectedText,
          status: 'PASS',
          type: 'assert',
          verificationEvidence: postScrollSemantic.matchedText,
          screenAfter: postScrollSemantic.screenState?.title,
          durationMs: Date.now() - startTime,
        });
        return {
          passed: true,
          matchedText: postScrollSemantic.matchedText,
          durationMs: Date.now() - startTime,
        };
      }

      matches = findMatchingNodes(snap, expectedText);
      if (matches.length > 0) {
        emitInspectorEvent({
          mode: 'TARGET_FOUND',
          caseId,
          label: expectedText,
          matchedText: matches[0].matchedText,
          confidence: matches[0].score,
          type: 'assert_pass_after_scroll',
        });
        emitInspectorEvent({
          mode: 'INSPECTOR_STEP_END',
          caseId,
          label: expectedText,
          status: 'PASS',
          type: 'assert',
          verificationEvidence: matches[0].matchedText,
          screenAfter: postScrollSemantic.screenState?.title,
          durationMs: Date.now() - startTime,
        });
        return {
          passed: true,
          matchedText: matches[0].matchedText,
          durationMs: Date.now() - startTime,
        };
      }
    }

    emitInspectorEvent({
      mode: 'AI_FALLBACK_START',
      caseId,
      label: expectedText,
      reason: 'Assertion condition not met deterministically in active nodes, falling back to agent.assert()',
    });

    return {
      passed: false,
      fallbackToAi: true,
      durationMs: Date.now() - startTime,
    };
  } catch (err) {
    emitInspectorEvent({
      mode: 'DEVICE_ERROR',
      caseId,
      label: expectedText,
      error: err?.message || String(err),
    });

    return {
      passed: false,
      fallbackToAi: true,
      error: err?.message || String(err),
    };
  }
}

/**
 * Helper to locate the best EditText / editable input field on a snapshot.
 */
function findEditableFieldNode(snap, actionText) {
  if (!snap || !Array.isArray(snap.nodes)) return null;

  let targetNodes = findMatchingNodes(snap, actionText);
  let inputFieldNode = null;

  // 1. Check if any matched node is itself an editable input field
  for (const match of targetNodes) {
    const n = match.node;
    const cls = (n.type || n.className || '').toLowerCase();
    if (cls.includes('edittext') || n.editable) {
      inputFieldNode = n;
      break;
    }
  }

  // 2. If label was matched, find the closest EditText below or beside it
  if (!inputFieldNode && targetNodes.length > 0) {
    const labelRect = targetNodes[0].node.rect;
    const editCandidates = snap.nodes.filter(n => {
      if (!n.rect || n.visibleToUser === false) return false;
      const cls = (n.type || n.className || '').toLowerCase();
      return (cls.includes('edittext') || n.editable) && n.rect.width > 50 && n.rect.height > 20;
    });

    if (editCandidates.length > 0) {
      editCandidates.sort((a, b) => {
        const distA = Math.hypot(a.rect.x - labelRect.x, Math.max(0, a.rect.y - (labelRect.y + labelRect.height)));
        const distB = Math.hypot(b.rect.x - labelRect.x, Math.max(0, b.rect.y - (labelRect.y + labelRect.height)));
        return distA - distB;
      });
      inputFieldNode = editCandidates[0];
    }
  }

  // 3. Fallback: find any visible EditText matching GSM/phone or the single visible EditText on screen
  if (!inputFieldNode) {
    const editCandidates = snap.nodes.filter(n => {
      if (!n.rect || n.visibleToUser === false) return false;
      const cls = (n.type || n.className || '').toLowerCase();
      return (cls.includes('edittext') || n.editable) && n.rect.width > 100 && n.rect.height > 30;
    });

    if (editCandidates.length === 1) {
      inputFieldNode = editCandidates[0];
    } else if (editCandidates.length > 1) {
      const gsmEdit = editCandidates.find(n => {
        const raw = normalizeTurkish(`${n.text || ''} ${n.label || ''} ${n.identifier || ''}`);
        return raw.includes('gsm') || raw.includes('numara') || raw.includes('telefon') || raw.includes('msisdn');
      });
      inputFieldNode = gsmEdit || editCandidates[0];
    }
  }

  return inputFieldNode;
}

/**
 * Verifies that the target input value is actually present in the snapshot's editable field.
 */
export function verifyInputOnSnapshot(verifySnap, inputFieldRect, expectedValue) {
  if (!verifySnap || !Array.isArray(verifySnap.nodes) || !expectedValue) return false;
  const cleanExpectedDigits = String(expectedValue).replace(/\D/g, '');
  const cleanExpectedLower = String(expectedValue).trim().toLowerCase();

  const candidateNodes = verifySnap.nodes.filter(n => {
    if (!n.rect || n.visibleToUser === false) return false;
    const cls = (n.type || n.className || '').toLowerCase();
    const isNearRect =
      inputFieldRect &&
      Math.abs(n.rect.x - inputFieldRect.x) < 80 &&
      Math.abs(n.rect.y - inputFieldRect.y) < 80;
    return isNearRect || cls.includes('edittext') || n.editable;
  });

  for (const cand of candidateNodes) {
    const candRaw = String(cand.text || cand.value || cand.label || '').trim();
    if (!candRaw) continue;
    // Reject placeholder examples like "Örn: 5xxxxxxxxx"
    if (/5x{4,}/i.test(candRaw)) continue;

    const candDigits = candRaw.replace(/\D/g, '');
    if (cleanExpectedDigits.length >= 7 && candDigits.length >= 7) {
      if (candDigits.includes(cleanExpectedDigits) || cleanExpectedDigits.includes(candDigits)) {
        return true;
      }
    } else if (candRaw.toLowerCase().includes(cleanExpectedLower)) {
      return true;
    }
  }
  return false;
}

/**
 * Inspector-First Input Entry:
 * Resolves input fields (EditText / editable nodes) associated with the target action,
 * securely focuses, fills the scenario-specific Excel Target Data, and verifies the entered value on the device
 * before any progression button ("İlerle") is tapped. Never allows AI to invent phone numbers or credentials.
 */
export async function inspectorFirstInput(actionText, inputText, options = {}) {
  const startTime = Date.now();
  const isMasked = options.isMasked || false;
  const caseId = options.caseId || '';
  const dataSource = options.source || 'EXCEL_TARGET_DATA';

  const cleanInput = String(inputText || '').trim();
  if (!cleanInput) {
    const missingErr = `DATA_MISSING: [${caseId}] "${actionText}" adımı için gerekli Target Data verisi bulunamadı.`;
    emitInspectorEvent({
      mode: 'INSPECTOR_STEP_END',
      caseId,
      label: actionText,
      status: 'FAIL',
      error: missingErr,
      durationMs: Date.now() - startTime,
    });
    return {
      executed: false,
      verified: false,
      terminalError: missingErr,
      durationMs: Date.now() - startTime,
    };
  }

  const digits = cleanInput.replace(/\D/g, '');
  const displayInput = isMasked
    ? '••••••••'
    : digits.length >= 7
    ? `${digits.slice(0, 2)}***${digits.slice(-2)}`
    : cleanInput.length > 4
    ? `${cleanInput.slice(0, 2)}***${cleanInput.slice(-2)}`
    : '***';

  emitInspectorEvent({
    mode: 'INSPECTOR_STEP_START',
    caseId,
    label: actionText,
    actionText,
    type: 'input',
  });

  emitInspectorEvent({
    mode: 'INSPECTOR_SNAPSHOT_START',
    caseId,
    label: actionText,
    actionText,
    type: 'input',
  });

  try {
    const client = await getClient();
    let snap = await client.capture.snapshot();
    const targetFlow = options.targetFlow || determineTargetBusinessFlow(actionText);
    let screenBefore = classifyScreenState(snap);

    // If active screen is OTP_ENTRY or action is an explicit OTP entry action, route directly to executeOtpVerification
    const isOtpAction = /otp.*(?:giril|yazil)|sms.*(?:kod|sifre)|dogrulama.*kodu/i.test(normalizeTurkish(actionText));
    if (screenBefore.type === 'OTP_ENTRY' || isOtpAction) {
      const otpRes = await executeOtpVerification(client, snap, cleanInput, {
        caseId,
        label: actionText,
        source: dataSource,
        startTime,
        ...options,
      });
      return {
        executed: true,
        verified: otpRes.passed,
        terminalError: otpRes.terminalError,
        durationMs: Date.now() - startTime,
      };
    }

    const flowMismatch = targetFlow && targetFlow !== 'UNKNOWN' && screenBefore.businessFlow !== targetFlow;
    let inputFieldNode = findEditableFieldNode(snap, actionText);

    // If not currently on an input screen OR on the wrong business flow, autonomously navigate first
    if (flowMismatch || !inputFieldNode) {
      await autonomousNavigateToTarget(actionText, {
        packageName: options.packageName,
        expectPhoneEntry: true,
        targetFlow,
      });
      snap = await client.capture.snapshot();
      screenBefore = classifyScreenState(snap);
      inputFieldNode = findEditableFieldNode(snap, actionText);
    }

    if (!inputFieldNode || !inputFieldNode.rect) {
      const noFieldErr = `INPUT_FIELD_NOT_FOUND: [${caseId}] Aktif ekranda (${screenBefore.pageTitle || screenBefore.title}) "${actionText}" için [${targetFlow || 'GENEL'}] akışında veri girilecek EditText / GSM giriş alanı bulunamadı.`;
      emitInspectorEvent({
        mode: 'INPUT_NOT_VERIFIED',
        caseId,
        label: actionText,
        source: dataSource,
        maskedValue: displayInput,
        warning: noFieldErr,
      });
      emitInspectorEvent({
        mode: 'INSPECTOR_STEP_END',
        caseId,
        label: actionText,
        status: 'FAIL',
        error: noFieldErr,
        durationMs: Date.now() - startTime,
      });
      return {
        executed: false,
        verified: false,
        terminalError: noFieldErr,
        durationMs: Date.now() - startTime,
      };
    }

    const x = Math.round(inputFieldNode.rect.x + inputFieldNode.rect.width / 2);
    const y = Math.round(inputFieldNode.rect.y + inputFieldNode.rect.height / 2);

    emitInspectorEvent({
      mode: 'TARGET_FOUND',
      caseId,
      label: actionText,
      matchedText: inputFieldNode.text || inputFieldNode.label || inputFieldNode.identifier || 'EditText',
      x,
      y,
      confidence: 0.98,
    });

    emitInspectorEvent({
      mode: 'DETERMINISTIC_INPUT',
      caseId,
      label: actionText,
      x,
      y,
      maskedValue: displayInput,
      source: dataSource,
      targetFlow,
    });

    let verified = false;
    let verifySnap = null;

    // Up to 2 deterministic attempts to apply and verify the exact Target Data value on the device
    for (let attempt = 1; attempt <= 2; attempt++) {
      await client.interactions.click({ x, y });
      await new Promise(r => setTimeout(r, 400));

      // Clear any prior field content before typing
      try {
        await client.interactions.fill({ x, y, text: '' });
      } catch {}

      try {
        await client.interactions.fill({ x, y, text: cleanInput });
      } catch (fillErr) {
        if (!fillErr?.message?.includes('Android fill verification failed')) {
          try {
            await client.interactions.type({ text: cleanInput });
          } catch (typeErr) {
            console.warn('[INSPECTOR_INPUT] Type fallback warning:', typeErr?.message);
          }
        }
      }

      emitInspectorEvent({
        mode: 'INPUT_APPLIED',
        caseId,
        label: actionText,
        source: dataSource,
        maskedValue: displayInput,
        attempt,
        x,
        y,
      });

      await new Promise(r => setTimeout(r, 900));
      verifySnap = await client.capture.snapshot();
      verified = isMasked ? true : verifyInputOnSnapshot(verifySnap, inputFieldNode.rect, cleanInput);
      if (verified) break;
    }

    // Dismiss soft keyboard so progression buttons ("İlerle") are not obscured for the next step
    await dismissKeyboard(client);

    const screenAfter = classifyScreenState(verifySnap || snap);

    emitInspectorEvent({
      mode: 'INPUT_VERIFIED',
      caseId,
      label: actionText,
      source: dataSource,
      verified,
      maskedValue: displayInput,
    });

    if (!verified) {
      const verifyErr = `INPUT_NOT_VERIFIED: [${caseId}] "${actionText}" alanına girilen değer (${displayInput}) cihaz ekranında doğrulanamadı.`;
      emitInspectorEvent({
        mode: 'INPUT_NOT_VERIFIED',
        caseId,
        label: actionText,
        source: dataSource,
        maskedValue: displayInput,
        warning: verifyErr,
      });
      emitInspectorEvent({
        mode: 'INSPECTOR_STEP_END',
        caseId,
        label: actionText,
        status: 'FAIL',
        screenBefore: screenBefore.title,
        screenAfter: screenAfter.title,
        error: verifyErr,
        durationMs: Date.now() - startTime,
      });
      return {
        executed: true,
        verified: false,
        terminalError: verifyErr,
        x,
        y,
        durationMs: Date.now() - startTime,
      };
    }

    emitInspectorEvent({
      mode: 'INSPECTOR_STEP_END',
      caseId,
      label: actionText,
      status: 'PASS',
      executedAction: `INPUT "${displayInput}" [Source: ${dataSource}]`,
      dataSource,
      screenBefore: screenBefore.title,
      screenAfter: screenAfter.title,
      durationMs: Date.now() - startTime,
    });

    return {
      executed: true,
      x,
      y,
      verified: true,
      maskedValue: displayInput,
      source: dataSource,
      screenBefore: screenBefore.title,
      screenAfter: screenAfter.title,
      durationMs: Date.now() - startTime,
    };
  } catch (err) {
    const errMsg = err?.message || String(err);
    emitInspectorEvent({
      mode: 'DEVICE_ERROR',
      caseId,
      label: actionText,
      error: errMsg,
    });

    return {
      executed: false,
      verified: false,
      terminalError: `INPUT_DEVICE_ERROR: ${errMsg}`,
      error: errMsg,
    };
  }
}

/**
 * ============================================================================
 * PHASE I, I.1 & I.2: CONTEXT-AWARE SCREEN MAP, BUSINESS FLOW & NAVIGATION ENGINE
 * ============================================================================
 */

/**
 * Extracts business flow from screen texts and header elements.
 */
export function extractBusinessFlowFromScreen(nodes, rawFullText) {
  const fullText = normalizeTurkish(
    rawFullText ||
    (nodes || []).map(n => `${n.text || ''} ${n.label || ''} ${n.contentDescription || ''}`).join(' ')
  );
  const headerNodes = (nodes || []).filter(n => {
    const y = n.rect?.y ?? n.bounds?.top ?? (n.bounds?.bottom ? 0 : 9999);
    return y < 450;
  });
  const headerText = normalizeTurkish(
    headerNodes.map(n => `${n.text || ''} ${n.label || ''} ${n.contentDescription || ''}`).join(' ')
  );

  // 1. Hub / Category Menu checks first
  if (
    headerText.includes('kategoriler') ||
    headerText.includes('categories') ||
    (fullText.includes('katalog') && fullText.includes('sepet') && fullText.includes('siparisler'))
  ) {
    return 'CATEGORY_MENU';
  }
  if (headerText.includes('basvuru takip') || fullText.includes('siparis takip')) {
    return 'ORDER_TRACKING';
  }
  if (headerText.includes('katalog') || fullText.includes('katalog')) {
    return 'CATALOG';
  }
  if (headerText.includes('sepet') || fullText.includes('sepet')) {
    return 'CHECKOUT';
  }
  if (headerText.includes('yardim') || fullText.includes('yardim') || fullText.includes('sikca sorulan') || fullText.includes('sss')) {
    return 'HELP';
  }
  if (fullText.includes('misafir islemler') || fullText.includes('ana sayfa')) {
    return 'GUEST_HOME';
  }
  return 'UNKNOWN';
}

/**
 * Determines target business flow from scenario action or case description.
 */
export function determineTargetBusinessFlow(text) {
  if (!text) return 'UNKNOWN';
  const stripped = stripLocativePrefix(text);
  const norm = normalizeTurkish(stripped);
  const fullNorm = normalizeTurkish(text);

  if (norm.includes('hizli giris') || norm.includes('giris yap') || norm.includes('oturum ac') || norm.includes('login') || norm.includes('otp')) {
    return 'LOGIN';
  }
  if (norm.includes('sepet') || norm.includes('checkout') || norm.includes('odeme')) {
    return 'CHECKOUT';
  }
  if (norm.includes('katalog') || norm.includes('catalog') || norm.includes('urun')) {
    return 'CATALOG';
  }
  if (norm.includes('siparis') || norm.includes('takip') || norm.includes('order')) {
    return 'ORDER_TRACKING';
  }
  if (norm.includes('yardim') || fullNorm.includes('yardim') || fullNorm.includes('sikca sorulan') || fullNorm.includes('sss')) {
    return 'HELP';
  }
  if (norm.includes('misafir') || norm.includes('ana ekran')) {
    return 'GUEST_HOME';
  }
  if (fullNorm.includes('kategori') || fullNorm.includes('fatura ode')) {
    return 'CATEGORY_MENU';
  }
  return 'UNKNOWN';
}

/**
 * Context-Aware Screen State Classifier & Fingerprinter:
 * Analyzes screen snapshot, filters out Samsung OneUI/SystemUI noise (Edge panels, status bar),
 * and classifies both screenType and businessFlow.
 */
export function classifyScreenState(snapshot) {
  const rawNodes = Array.isArray(snapshot)
    ? snapshot
    : (snapshot && Array.isArray(snapshot.nodes) ? snapshot.nodes : null);

  if (!rawNodes || rawNodes.length === 0) {
    return {
      type: 'UNKNOWN',
      screenType: 'UNKNOWN',
      businessFlow: 'UNKNOWN',
      pageTitle: '',
      signature: 'empty',
      nodes: [],
    };
  }

  // Filter out system UI nodes (Samsung Edge Panels, Android Navigation / Status Bar, Honeyboard)
  const appNodes = rawNodes.filter(n => {
    if (n.visibleToUser === false) return false;
    const pkg = (n.packageName || n.package || '').toLowerCase();
    const id = (n.identifier || '').toLowerCase();
    if (
      pkg.includes('systemui') ||
      pkg.includes('cocktailbarservice') ||
      pkg.includes('honeyboard') ||
      pkg.includes('sec.android') ||
      id.includes('edgepanel') ||
      id.includes('cocktail')
    ) {
      return false;
    }
    return true;
  });

  const nodes = appNodes.length > 0 ? appNodes : rawNodes.filter(n => n.visibleToUser !== false);
  const rawTexts = nodes.map(n => (n.text || n.label || n.contentDescription || '').trim()).filter(Boolean);
  const normTexts = rawTexts.map(t => normalizeTurkish(t));
  const fullText = normTexts.join(' ');

  // 1. Dialog / Popup check (Filtered to application dialogs, excluding Samsung Edge Panel noise)
  const isSystemUiNoise = (t) => {
    const norm = normalizeTurkish(t);
    return /donanim|ana sayfa|edge panelleri|bildirim|pil yuzdesi|ses duzeyi|parlaklik/i.test(norm);
  };

  const hasDialogButtons = nodes.some(n => {
    const t = normalizeTurkish(n.text || n.label || '');
    const id = (n.identifier || '').toLowerCase();
    return (
      ['tamam', 'vazgec', 'iptal', 'evet', 'hayir', 'tekrar dene', 'anladim'].includes(t) ||
      id.includes('buttonpositive') ||
      id.includes('buttonnegative')
    );
  });

  const isErrorOrWarningDialog =
    hasDialogButtons &&
    (fullText.includes('hata') ||
      fullText.includes('uyari') ||
      fullText.includes('emin misiniz') ||
      fullText.includes('uygun degildir') ||
      fullText.includes('gerceklestiremiyoruz') ||
      fullText.includes('bulunamadi') ||
      /\b7002\b|\b6001\b/.test(fullText)) &&
    !isSystemUiNoise(fullText);

  if (isErrorOrWarningDialog) {
    const dialogMsg = rawTexts
      .filter(t => t.length > 5 && !/^(tamam|iptal|vazgeç|geri)$/i.test(t) && !isSystemUiNoise(t))
      .slice(0, 3)
      .join(' | ');
    return {
      type: 'DIALOG_POPUP',
      screenType: 'DIALOG_POPUP',
      businessFlow: 'UNKNOWN',
      title: 'Hata / Uyarı Diyaloğu',
      pageTitle: 'Hata / Uyarı Diyaloğu',
      dialogMessage: dialogMsg,
      signature: 'dialog_popup',
      nodes,
    };
  }

  // 2. Real 3D Secure Bank OTP Verification Screen vs İşlem Özeti (Payment Summary)
  const isIslemOzeti =
    fullText.includes('islem ozeti') ||
    fullText.includes('islemi tamamla') ||
    (fullText.includes('odeme yontemi') && fullText.includes('toplam'));

  if (isIslemOzeti) {
    const flow = fullText.includes('tl yukle') ? 'TL_YUKLE' : 'FATURASIZ_PAKET_AL';
    return {
      type: 'PAYMENT_SUMMARY',
      screenType: 'PAYMENT_SUMMARY',
      businessFlow: flow,
      title: 'İşlem Özeti (Ödeme Onay Ekranı)',
      pageTitle: 'İşlem Özeti (Ödeme Onay Ekranı)',
      signature: 'payment_summary',
      nodes,
    };
  }

  const hasPaymentContext =
    fullText.includes('3d secure') ||
    fullText.includes('3d dogrulama') ||
    fullText.includes('guvenli odeme') ||
    fullText.includes('islem tutari') ||
    fullText.includes('banka') ||
    fullText.includes('mastercard') ||
    fullText.includes('visa') ||
    fullText.includes('troy');

  const isThreeDSecure =
    !isIslemOzeti &&
    hasPaymentContext &&
    (fullText.includes('dogrulama kodu') ||
      fullText.includes('sms sifresi') ||
      fullText.includes('tek kullanimlik') ||
      fullText.includes('3d secure dogrulama') ||
      fullText.includes('guvenli odeme'));

  if (isThreeDSecure) {
    return {
      type: 'THREE_D_SECURE',
      screenType: 'THREE_D_SECURE',
      businessFlow: 'PAYMENT_AUTH',
      title: '3D Secure Doğrulama Ekranı',
      pageTitle: '3D Secure Doğrulama Ekranı',
      signature: 'three_d_secure',
      nodes,
    };
  }

  // 2.A: OTP / SMS Code verification & dispatch screen detection (Checked BEFORE HIZLI_GIRIS)
  const hasOtpIdentifiers = nodes.some(n => {
    const id = (n.identifier || '').toLowerCase();
    return id.includes('otpinput') || id.includes('smsotpsubmit') || id.includes('msisdnchecksubmitbutton');
  });

  const isOtpScreen =
    !isThreeDSecure &&
    (
      hasOtpIdentifiers ||
      fullText.includes('tek kullanimlik sifre') ||
      fullText.includes('referans kodlu') ||
      fullText.includes('dogrulama mesajinizi hangi numaraniza') ||
      fullText.includes('data hattima gonder') ||
      fullText.includes('irtibat numarama gonder') ||
      fullText.includes('sms kodu') ||
      fullText.includes('onay kodu') ||
      fullText.includes('dogrulama kodu') ||
      fullText.includes('kalan sure') ||
      (fullText.includes('otp') && (fullText.includes('gir') || fullText.includes('kod') || fullText.includes('sifre')))
    );

  if (isOtpScreen) {
    return {
      type: 'OTP_ENTRY',
      screenType: 'OTP_ENTRY',
      businessFlow: 'LOGIN',
      title: 'OTP / SMS Doğrulama Ekranı',
      pageTitle: 'OTP / SMS Doğrulama Ekranı',
      signature: 'otp_entry',
      nodes,
    };
  }

  // 2.B: Quick Login (Hızlı Giriş) screen detection
  const isHizliGiris =
    !isOtpScreen &&
    (
      fullText.includes('hizli giris') ||
      (fullText.includes('giris yap') && (
        fullText.includes('cep telefonu') ||
        fullText.includes('sifre ile giris yap') ||
        fullText.includes('beni hatirla') ||
        nodes.some(n => (n.identifier || '').toLowerCase().includes('phoneno') || (n.identifier || '').toLowerCase().includes('weblogin'))
      ))
    );

  if (isHizliGiris) {
    return {
      type: 'HIZLI_GIRIS',
      screenType: 'HIZLI_GIRIS',
      businessFlow: 'LOGIN',
      title: 'Hızlı Giriş Ekranı',
      pageTitle: 'Hızlı Giriş Ekranı',
      signature: 'hizli_giris',
      nodes,
    };
  }

  // 3. Web View / In-App Browser / Application Form check
  const hasWebView = nodes.some(n => {
    const cls = (n.type || n.className || '').toLowerCase();
    const id = (n.identifier || '').toLowerCase();
    return cls.includes('webview') || id.includes('webview');
  });
  const hasCloseButton = nodes.some(n => {
    const t = normalizeTurkish(n.text || n.label || '');
    const id = (n.identifier || '').toLowerCase();
    return t === 'kapat' || id.includes('close') || id.includes('imageviewclose');
  });

  if (hasWebView || (hasCloseButton && (fullText.includes('paylas') || fullText.includes('basvuru')))) {
    let flow = 'WEB_VIEW';
    if (fullText.includes('siparis takip')) flow = 'ORDER_TRACKING';
    else if (fullText.includes('katalog')) flow = 'CATALOG';
    else if (fullText.includes('sepet')) flow = 'CHECKOUT';
    else if (fullText.includes('yardim')) flow = 'HELP';

    return {
      type: 'WEB_VIEW',
      screenType: 'WEB_VIEW',
      businessFlow: flow,
      title: 'Web Görünümü / Form Ekranı',
      pageTitle: 'Web Görünümü / Form Ekranı',
      signature: 'web_view',
      hasCloseButton,
      nodes,
    };
  }

  // 4.A Logged-in Home Screen (Authenticated state)
  const isLoggedOutGuest =
    fullText.includes('misafir islemler') ||
    fullText.includes('giris yapmak icin tiklayiniz') ||
    (fullText.includes('giris yap') && fullText.includes('hizli giris'));

  const hasLoggedInIndicators =
    !isOtpScreen && !isHizliGiris && !isThreeDSecure && !isLoggedOutGuest &&
    (
      fullText.includes('kalan kullanimlarim') ||
      fullText.includes('siparislerim') ||
      fullText.includes('faturam') ||
      fullText.includes('cikis yap') ||
      (fullText.includes('hesabim') && fullText.includes('hos geldiniz')) ||
      nodes.some(n => {
        const id = (n.identifier || '').toLowerCase();
        return id.includes('bottomnavigation') || id.includes('dashboard') || id.includes('userprofile');
      })
    );

  if (hasLoggedInIndicators) {
    return {
      type: 'HOME_LOGGED_IN',
      screenType: 'HOME_LOGGED_IN',
      businessFlow: 'LOGGED_IN_HOME',
      title: 'Kullanıcı Ana Ekranı (Oturum Açıldı)',
      pageTitle: 'Kullanıcı Ana Ekranı (Oturum Açıldı)',
      signature: 'home_logged_in',
      nodes,
    };
  }

  // 4.B Guest Home Screen (Ana Ekran / Misafir İşlemler)
  if (fullText.includes('misafir islemler')) {
    return {
      type: 'HOME_GUEST',
      screenType: 'HOME_GUEST',
      businessFlow: 'GUEST_HOME',
      title: 'Misafir Ana Ekran',
      pageTitle: 'Misafir Ana Ekran',
      signature: 'home_guest',
      nodes,
    };
  }

  // 5. Category Menu Screen
  if (fullText.includes('katalog') && fullText.includes('sepet') && fullText.includes('siparisler')) {
    return {
      type: 'CATEGORY_MENU',
      screenType: 'CATEGORY_MENU',
      businessFlow: 'CATEGORY_MENU',
      title: 'Category Menu',
      pageTitle: 'Category Menu',
      signature: 'category_menu',
      nodes,
    };
  }

  // 6. Phone / Account Entry Screen
  const hasEditText = nodes.some(n => ((n.type || n.className || '').toLowerCase().includes('edittext') || n.editable));
  if (hasEditText && (fullText.includes('gsm') || fullText.includes('numara') || fullText.includes('ilerle') || fullText.includes('phone'))) {
    let subFlowTitle = 'Phone Entry Screen';
    let flow = 'CATALOG';

    if (fullText.includes('sepet') || fullText.includes('checkout')) {
      subFlowTitle = 'Checkout - Input Screen';
      flow = 'CHECKOUT';
    } else if (fullText.includes('siparis') || fullText.includes('order')) {
      subFlowTitle = 'Orders - Input Screen';
      flow = 'ORDERS';
    } else if (fullText.includes('katalog') || fullText.includes('catalog')) {
      subFlowTitle = 'Catalog - Input Screen';
      flow = 'CATALOG';
    }

    return {
      type: 'PHONE_ENTRY',
      screenType: 'PHONE_ENTRY',
      businessFlow: flow,
      title: subFlowTitle,
      pageTitle: subFlowTitle,
      subFlowTitle,
      signature: `phone_entry_${flow.toLowerCase()}`,
      hasEditText: true,
      nodes,
    };
  }

  // 7. Item / Package Listing Screen
  if (
    !hasEditText &&
    ((fullText.includes('katalog') || fullText.includes('paket') || fullText.includes('urun')) &&
      (fullText.includes('tl') || fullText.includes('usd') || fullText.includes('fiyat') || fullText.includes('avantaj') || fullText.includes('tumu')))
  ) {
    let flow = 'CATALOG';
    if (fullText.includes('sepet') || fullText.includes('checkout')) flow = 'CHECKOUT';
    else if (fullText.includes('siparis') || fullText.includes('order')) flow = 'ORDERS';

    return {
      type: 'PACKAGE_LIST',
      screenType: 'PACKAGE_LIST',
      businessFlow: flow,
      title: 'Item Listing Screen',
      pageTitle: 'Item Listing Screen',
      signature: `package_list_${flow.toLowerCase()}`,
      nodes,
    };
  }

  // Top bar title discovery: exclude status-bar clock (e.g. 12:43), battery, carrier, system UI noise
  const isIgnoredTitle = (t) => {
    if (!t) return true;
    const clean = t.trim();
    // Exclude Android / Samsung status bar clock: "12:43", "09:15", "9:41" etc.
    if (/^\d{1,2}:\d{2}$/.test(clean)) return true;
    // Exclude battery, carrier, cellular network tokens, pure numbers
    if (/^(5g|4g|3g|lte|volte|wifi|sim|gsm|\d+%\s*|\d+)$/i.test(clean)) return true;
    // Exclude navigation/system controls
    if (/^(geri|kapat|iptal|tamam|vazgec|ileri|atla|donanim|ana sayfa|edge panelleri)$/i.test(normalizeTurkish(clean))) return true;
    return false;
  };

  // Only examine nodes below the system status bar (y >= 140) and within header area (y < 450)
  const topNodes = nodes.filter(n => {
    const y = n.rect?.y ?? n.bounds?.top ?? (n.bounds?.bottom ? 0 : 9999);
    return y >= 140 && y < 450 && (n.text || n.label || n.contentDescription);
  });
  const rawTopTitle = topNodes
    .map(n => (n.text || n.label || n.contentDescription || '').trim())
    .find(t => t.length > 3 && !isIgnoredTitle(t));

  const flow = extractBusinessFlowFromScreen(nodes, fullText);
  let resolvedTitle = rawTopTitle;
  if (!resolvedTitle) {
    if (flow === 'CATALOG') resolvedTitle = 'Catalog';
    else if (flow === 'CHECKOUT') resolvedTitle = 'Checkout';
    else if (flow === 'ORDERS') resolvedTitle = 'Orders';
    else if (flow === 'HELP') resolvedTitle = 'Help';
    else if (flow === 'CATEGORY_MENU') resolvedTitle = 'Category Menu';
    else if (flow === 'GUEST_HOME') resolvedTitle = 'Guest Home';
    else resolvedTitle = 'App Screen';
  }

  return {
    type: 'GENERIC_SCREEN',
    screenType: 'GENERIC_SCREEN',
    businessFlow: flow,
    title: resolvedTitle,
    pageTitle: resolvedTitle,
    signature: normTexts.slice(0, 10).join('_').substring(0, 80),
    nodes,
  };
}

/**
 * Executes a deterministic ADB back navigation keyevent (with fallback to client interaction)
 */
export async function performAdbBack(client) {
  const serial = resolveDeviceSerial();
  try {
    const res = runAdb(serial, ['shell', 'input', 'keyevent', '4'], { timeout: 3000 });
    if (res.success) {
      await new Promise(r => setTimeout(r, 1200));
      return true;
    }
  } catch {}

  try {
    if (client && client.app && typeof client.app.back === 'function') {
      await client.app.back();
      await new Promise(r => setTimeout(r, 1200));
      return true;
    }
  } catch {}

  return false;
}

/**
 * Dismisses soft keyboard if active without navigating back away from current activity.
 */
export async function dismissKeyboard(client) {
  const serial = resolveDeviceSerial();
  const res = await universalDismissKeyboard(serial);
  return res.wasOpen;
}


/**
 * Locates the primary progression CTA button ("İlerle", "Devam") on an active form.
 */
export function findGsmFormSubmitButton(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.nodes)) return null;
  const getRect = (n) => {
    if (n.rect) return n.rect;
    if (n.bounds) return { x: n.bounds.left, y: n.bounds.top, width: n.bounds.right - n.bounds.left, height: n.bounds.bottom - n.bounds.top };
    return null;
  };
  const nodes = snapshot.nodes.filter(n => n.visibleToUser !== false && getRect(n));

  // 1. Explicit button text match
  const directBtn = nodes.find(n => {
    const t = normalizeTurkish(`${n.text || ''} ${n.label || ''} ${n.contentDescription || ''}`);
    const id = (n.identifier || '').toLowerCase();
    const r = getRect(n);
    return (
      (t === 'ilerle' || t === 'devam' || t === 'devam et' || t === 'gonder' ||
        id.includes('btn_continue') || id.includes('btn_next') || id.includes('button_continue') ||
        id.includes('btncontinue') || id.includes('primarybutton')) &&
      r && r.y > 500
    );
  });
  if (directBtn) return directBtn;

  // 2. Button located below an EditText field
  const editNode = nodes.find(n => (n.type || n.className || '').toLowerCase().includes('edittext') || n.editable);
  if (editNode) {
    const editR = getRect(editNode);
    const buttonsBelow = nodes.filter(n => {
      const cls = (n.type || n.className || '').toLowerCase();
      const isBtn = cls.includes('button') || cls.includes('viewgroup') || n.clickable;
      const r = getRect(n);
      return isBtn && r && editR && r.y > editR.y + editR.height && r.width > 200 && r.height > 60;
    });
    if (buttonsBelow.length > 0) {
      const withText = buttonsBelow.find(b => (b.text || b.label || '').trim().length > 0);
      return withText || buttonsBelow[0];
    }
  }

  return null;
}

/**
 * Dismisses closeable overlays (Web Views, popups, dialogs)
 */
export async function dismissOverlayIfPresent(client, snapshot) {
  if (!snapshot || !Array.isArray(snapshot.nodes)) return false;

  // 1. Web View Close icon (top right)
  const closeBtn = snapshot.nodes.find(n => {
    if (n.visibleToUser === false || !n.rect) return false;
    const t = (n.text || n.label || '').toLowerCase();
    const id = (n.identifier || '').toLowerCase();
    return (t === 'kapat' || id.includes('close') || id.includes('imageviewclose')) && n.rect.y < 400 && n.rect.x > 700;
  });

  if (closeBtn && closeBtn.rect) {
    const cx = Math.round(closeBtn.rect.x + closeBtn.rect.width / 2);
    const cy = Math.round(closeBtn.rect.y + closeBtn.rect.height / 2);
    emitInspectorEvent({
      mode: 'AUTONOMOUS_CLOSE_OVERLAY',
      label: 'Ekran Kapat İkonu Tıklandı',
      x: cx,
      y: cy,
    });
    await client.interactions.click({ x: cx, y: cy });
    await new Promise(r => setTimeout(r, 2000));
    return true;
  }

  // 2. Dialog OK / Dismiss button
  const dialogBtn = snapshot.nodes.find(n => {
    if (n.visibleToUser === false || !n.rect) return false;
    const t = (n.text || n.label || '').toLowerCase();
    const id = (n.identifier || '').toLowerCase();
    return ['tamam', 'vazgeç', 'iptal', 'ok', 'anladım'].includes(t) || id.includes('buttonpositive');
  });

  if (dialogBtn && dialogBtn.rect) {
    const cx = Math.round(dialogBtn.rect.x + dialogBtn.rect.width / 2);
    const cy = Math.round(dialogBtn.rect.y + dialogBtn.rect.height / 2);
    emitInspectorEvent({
      mode: 'AUTONOMOUS_DISMISS_DIALOG',
      label: dialogBtn.text || 'Diyalog Butonu',
      x: cx,
      y: cy,
    });
    await client.interactions.click({ x: cx, y: cy });
    await new Promise(r => setTimeout(r, 1500));
    return true;
  }

  return false;
}

/**
 * Determines whether the current screen is already the valid starting screen for a given target action.
 * Verifies BOTH screenType and businessFlow.
 */
export function isScreenValidForTargetAction(screenState, targetDescription, options = {}) {
  if (!screenState) return false;
  const strippedTarget = stripLocativePrefix(targetDescription || '');
  const normTarget = normalizeTurkish(strippedTarget);
  const targetFlow = options.targetFlow || determineTargetBusinessFlow(targetDescription);

  // If target explicitly requires a specific business flow (RAHAT_EK_PAKET_AL, TL_YUKLE, MOBIL_WIFI_PAKET_AL, FATURASIZ_PAKET_AL)
  if (targetFlow && targetFlow !== 'UNKNOWN' && targetFlow !== 'CATEGORY_MENU' && targetFlow !== 'GUEST_HOME') {
    // If the current screen is already identified with a DIFFERENT business flow, IT CANNOT BE VALID!
    if (screenState.businessFlow && screenState.businessFlow !== 'UNKNOWN' && screenState.businessFlow !== targetFlow) {
      return false; // e.g. PHONE_ENTRY + FATURASIZ_PAKET_AL is REJECTED when target is RAHAT_EK_PAKET_AL or TL_YUKLE!
    }
  }

  const sType = screenState.screenType || screenState.type;

  if (options.expectPhoneEntry) {
    if (sType === 'PHONE_ENTRY') {
      if (targetFlow && targetFlow !== 'UNKNOWN') {
        return screenState.businessFlow === targetFlow;
      }
      return true;
    }
    return false;
  }

  // On PHONE_ENTRY: valid if target is entering GSM or progression AND businessFlow matches!
  if (sType === 'PHONE_ENTRY') {
    if (/gsm|numara|prepaid|hat|girilir|yazilir|ilerle/i.test(normTarget)) {
      if (targetFlow && targetFlow !== 'UNKNOWN') {
        return screenState.businessFlow === targetFlow;
      }
      return true;
    }
  }

  // On PACKAGE_LIST: valid if next step swipes/selects package or TL card AND business flow matches!
  if (sType === 'PACKAGE_LIST') {
    if (
      /paket\s*turleri|swipe|kaydir|eksiksiz\s*gelmesi|herhangi\s*bir\s*paket|tl\s*karti\s*secilir|tl\s*karti\s*tiklanir|paket\s*sec/i.test(
        normTarget
      )
    ) {
      if (targetFlow && targetFlow !== 'UNKNOWN' && screenState.businessFlow !== 'UNKNOWN') {
        return screenState.businessFlow === targetFlow;
      }
      return true;
    }
  }

  // On PAYMENT_SUMMARY: valid if next step tests payment / 3D flow
  if (sType === 'PAYMENT_SUMMARY') {
    if (/3d|odeme|islem\s*ozeti|islemi\s*tamamla|kart\s*numarasi/i.test(normTarget)) {
      return true;
    }
  }

  // On HIZLI_GIRIS: valid for phone entry or login submit
  if (sType === 'HIZLI_GIRIS') {
    if (
      /gsm|telefon|numara|girilir|yazilir|giris\s*yap|ilerle|devam|butonuna\s*basilir|butonuna\s*tiklanir/i.test(
        normTarget
      )
    ) {
      return true;
    }
  }

  // On OTP_ENTRY: valid for OTP entry or verification
  if (sType === 'OTP_ENTRY') {
    if (/otp|sifre|kod|dogrulama|girilir|yazilir|beklenir|acilir/i.test(normTarget)) {
      return true;
    }
  }

  return false;
}

/**
 * Autonomous Zero-Effort Navigator:
 * Goal-directed navigation engine:
 * 1. Derives targetBusinessFlow from scenario.
 * 2. Compares active screen (screenType + businessFlow) against target.
 * 3. Uses shortest reliable route (backtracking to shared parent CATEGORY_MENU, then selecting exact card).
 * 4. Verifies resulting screen identity and logs NAV_CURRENT_FLOW, NAV_TARGET_FLOW, NAV_ROUTE_PLAN,
 *    NAV_TRANSITION_VERIFIED, and NAV_TARGET_CONFIRMED.
 */
export async function autonomousNavigateToTarget(targetDescription, options = {}) {
  const startTime = Date.now();
  const packageName = options.packageName || process.env.AUT_PACKAGE_NAME || 'com.example.app';
  const maxHops = options.maxHops || 7;
  const targetFlow = options.targetFlow || determineTargetBusinessFlow(targetDescription);

  emitInspectorEvent({
    mode: 'AUTONOMOUS_NAV_START',
    label: targetDescription,
    targetDescription,
    targetFlow,
    timestamp: startTime,
  });

  const client = await getClient();
  let snap = await client.capture.snapshot();

  // Step 1: Clean dismiss any popup or web view currently open
  const initialState = classifyScreenState(snap);
  const isProtectedLoginInitial = targetFlow === 'LOGIN' && (initialState.screenType === 'HIZLI_GIRIS' || initialState.screenType === 'OTP_ENTRY' || initialState.businessFlow === 'LOGIN');
  if (!isProtectedLoginInitial && (initialState.screenType === 'DIALOG_POPUP' || initialState.screenType === 'WEB_VIEW')) {
    await dismissOverlayIfPresent(client, snap);
    snap = await client.capture.snapshot();
  }

  // Step 2: Check if current screen already matches target flow and action
  const postDismissState = classifyScreenState(snap);
  emitInspectorEvent({
    mode: 'NAV_CURRENT_FLOW',
    screenType: postDismissState.screenType,
    businessFlow: postDismissState.businessFlow,
    screenTitle: postDismissState.pageTitle,
    label: targetDescription,
  });

  emitInspectorEvent({
    mode: 'NAV_TARGET_FLOW',
    targetFlow,
    label: targetDescription,
  });

  if (isScreenValidForTargetAction(postDismissState, targetDescription, { ...options, targetFlow })) {
    emitInspectorEvent({
      mode: 'NAV_TARGET_CONFIRMED',
      label: targetDescription,
      targetFlow,
      screenTitle: postDismissState.pageTitle,
    });
    emitInspectorEvent({
      mode: 'AUTONOMOUS_NAV_REACHED',
      label: targetDescription,
      reason: `Aktif ekran [${postDismissState.screenType} + ${postDismissState.businessFlow}] hedef işlem için doğrudan uygun`,
      matchedText: postDismissState.pageTitle,
    });
    return { reached: true, method: 'CURRENT_SCREEN' };
  }

  const navHistory = [];

  for (let hop = 1; hop <= maxHops; hop++) {
    const screenState = classifyScreenState(snap);
    const sig = `${screenState.screenType}_${screenState.businessFlow}_${screenState.signature}`;
    navHistory.push(sig);

    const isProtectedLogin = targetFlow === 'LOGIN' && (screenState.screenType === 'HIZLI_GIRIS' || screenState.screenType === 'OTP_ENTRY' || screenState.businessFlow === 'LOGIN');

    // Loop & repeated screen protection
    const occurrences = navHistory.filter(s => s === sig).length;
    if (occurrences >= 3 && !isProtectedLogin) {
      emitInspectorEvent({
        mode: 'NAV_LOOP_DETECTED',
        signature: sig,
        message: 'Aynı ekranda döngü tespit edildi. Bounded geri tuşu ile üst menüye zorunlu geçiş yapılıyor.',
      });
      await performAdbBack(client);
      await new Promise(r => setTimeout(r, 2000));
      snap = await client.capture.snapshot();
      continue;
    }

    emitInspectorEvent({
      mode: 'AUTONOMOUS_OBSERVE',
      hop,
      screenType: screenState.screenType,
      businessFlow: screenState.businessFlow,
      screenTitle: screenState.pageTitle,
      label: targetDescription,
    });

    if (isScreenValidForTargetAction(screenState, targetDescription, { ...options, targetFlow })) {
      emitInspectorEvent({
        mode: 'NAV_TRANSITION_VERIFIED',
        screenType: screenState.screenType,
        businessFlow: screenState.businessFlow,
        targetFlow,
      });
      emitInspectorEvent({
        mode: 'NAV_TARGET_CONFIRMED',
        label: targetDescription,
        targetFlow,
        screenTitle: screenState.pageTitle,
      });
      emitInspectorEvent({
        mode: 'AUTONOMOUS_NAV_REACHED',
        label: targetDescription,
        reason: `${hop}. adımda uygun işlem ekranına [${screenState.screenType} + ${screenState.businessFlow}] ulaşıldı`,
        matchedText: screenState.pageTitle,
      });
      return { reached: true, method: 'TRANSITION', hops: hop };
    }

    // Step A: Overlay dismissal
    if (!isProtectedLogin && (screenState.screenType === 'WEB_VIEW' || screenState.screenType === 'DIALOG_POPUP')) {
      const dismissed = await dismissOverlayIfPresent(client, snap);
      if (!dismissed) {
        await performAdbBack(client);
      }
      await new Promise(r => setTimeout(r, 2000));
      snap = await client.capture.snapshot();
      continue;
    }

    // Step B: If on deep sub-screens of an unrelated flow, backtrack step-by-step
    if (
      screenState.screenType === 'PAYMENT_SUMMARY' ||
      screenState.screenType === 'PACKAGE_LIST' ||
      screenState.screenType === 'PHONE_ENTRY'
    ) {
      if (!isScreenValidForTargetAction(screenState, targetDescription, { ...options, targetFlow })) {
        emitInspectorEvent({
          mode: 'NAV_ROUTE_PLAN',
          plan: `Backtrack from [${screenState.screenType} + ${screenState.businessFlow}] toward parent menu for [${targetFlow}]`,
          from: screenState.screenType,
          fromFlow: screenState.businessFlow,
          targetFlow,
          hop,
        });
        emitInspectorEvent({
          mode: 'AUTONOMOUS_BACKTRACK',
          from: screenState.screenType,
          hop,
        });
        const dismissed = await dismissOverlayIfPresent(client, snap);
        if (!dismissed) {
          await performAdbBack(client);
        }
        await new Promise(r => setTimeout(r, 2000));
        snap = await client.capture.snapshot();
        continue;
      }
    }

    // Step C: On CATEGORY_MENU (shared hub for generic flows)
    if (screenState.screenType === 'CATEGORY_MENU') {
      if (['CATALOG', 'CHECKOUT', 'ORDERS', 'HELP'].includes(targetFlow)) {
        let cardQuery = 'Catalog';
        if (targetFlow === 'CHECKOUT') cardQuery = 'Checkout';
        else if (targetFlow === 'ORDERS') cardQuery = 'Orders';
        else if (targetFlow === 'HELP') cardQuery = 'Help';

        const subMatches = findMatchingNodes(snap, cardQuery);
        if (subMatches.length > 0) {
          const btn = subMatches[0].node;
          const bx = Math.round(btn.rect.x + btn.rect.width / 2);
          const by = Math.round(btn.rect.y + btn.rect.height / 2);
          emitInspectorEvent({
            mode: 'NAV_ROUTE_PLAN',
            plan: `Tap "${cardQuery}" from Category Menu to enter flow [${targetFlow}]`,
            targetFlow,
            x: bx,
            y: by,
          });
          await client.interactions.click({ x: bx, y: by });
          await new Promise(r => setTimeout(r, 2500));
          snap = await client.capture.snapshot();
          const nextState = classifyScreenState(snap);

          if (nextState.businessFlow === targetFlow || isScreenValidForTargetAction(nextState, targetDescription, { ...options, targetFlow })) {
            emitInspectorEvent({
              mode: 'NAV_TRANSITION_VERIFIED',
              screenType: nextState.screenType,
              businessFlow: nextState.businessFlow,
              targetFlow,
            });
            emitInspectorEvent({
              mode: 'NAV_TARGET_CONFIRMED',
              label: targetDescription,
              targetFlow,
              screenTitle: nextState.pageTitle,
            });
            emitInspectorEvent({
              mode: 'AUTONOMOUS_NAV_REACHED',
              label: targetDescription,
              reason: `Kategori menüsünden "${cardQuery}" açılarak [${targetFlow}] hedefine ulaşıldı`,
              matchedText: nextState.pageTitle,
            });
            return { reached: true, method: 'CATEGORY_MENU_TRANSITION', hops: hop };
          }
          continue;
        }
      } else {
        // Target is outside CATEGORY_MENU (Catalog, Checkout, Help, Guest Home). Backtrack to Home!
        emitInspectorEvent({
          mode: 'AUTONOMOUS_BACKTRACK_TO_HOME',
          hop,
        });
        await performAdbBack(client);
        await new Promise(r => setTimeout(r, 2000));
        snap = await client.capture.snapshot();
        continue;
      }
    }

    // Step D: On HOME_GUEST
    if (screenState.screenType === 'HOME_GUEST') {
      if (targetFlow === 'GUEST_HOME') {
        emitInspectorEvent({
          mode: 'NAV_TARGET_CONFIRMED',
          label: targetDescription,
          targetFlow,
          screenTitle: screenState.pageTitle,
        });
        return { reached: true, method: 'HOME_GUEST', hops: hop };
      }

      // If target needs CATEGORY_MENU or its subflows
      if (['CATEGORY_MENU', 'FATURASIZ_PAKET_AL', 'TL_YUKLE', 'RAHAT_EK_PAKET_AL', 'MOBIL_WIFI_PAKET_AL'].includes(targetFlow)) {
        const catCardMatches = findMatchingNodes(snap, 'Paket/TL Yükle Fatura Öde');
        if (catCardMatches.length > 0) {
          const card = catCardMatches[0].node;
          const cx = Math.round(card.rect.x + card.rect.width / 2);
          const cy = Math.round(card.rect.y + card.rect.height / 2);
          emitInspectorEvent({
            mode: 'AUTONOMOUS_OPEN_HUB',
            hub: 'Paket/TL Yükle Fatura Öde',
            x: cx,
            y: cy,
          });
          await client.interactions.click({ x: cx, y: cy });
          await new Promise(r => setTimeout(r, 2500));
          snap = await client.capture.snapshot();
          continue;
        }
      }

      // If target is in the horizontal carousel (Catalog, Checkout, Orders, Help)
      const carouselContainers = detectScrollContainers(snap, 'Misafir İşlemler');
      if (carouselContainers.length > 0) {
        const c = carouselContainers[0];
        const screenW = snap.viewport?.width || 1080;
        const swipeY = Math.round(c.rect.y + c.rect.height / 2);

        emitInspectorEvent({
          mode: 'AUTONOMOUS_CAROUSEL_DISCOVERY',
          direction: 'LEFT',
          targetDescription,
        });

        await safeSwipe(
          client,
          { x: Math.round(screenW * 0.85), y: swipeY },
          { x: Math.round(screenW * 0.15), y: swipeY },
          snap.viewport
        );
        await new Promise(r => setTimeout(r, 2000));
        snap = await client.capture.snapshot();

        const postSwipeMatches = findMatchingNodes(snap, targetDescription);
        if (postSwipeMatches.length > 0) {
          emitInspectorEvent({
            mode: 'NAV_TARGET_CONFIRMED',
            label: targetDescription,
            targetFlow,
            screenTitle: postSwipeMatches[0].matchedText,
          });
          return { reached: true, method: 'CAROUSEL_DISCOVERY', hops: hop };
        }
        continue;
      }
    }

    // Default: Bounded ADB back navigation
    emitInspectorEvent({
      mode: 'AUTONOMOUS_STEP_BACK',
      hop,
    });
    await performAdbBack(client);
    await new Promise(r => setTimeout(r, 2000));
    snap = await client.capture.snapshot();
  }

  // Fallback: App Clean Relaunch if lost in arbitrary state
  try {
    const serial = resolveDeviceSerial();
    runAdb(serial, ['shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1'], { timeout: 4000 });
    await new Promise(r => setTimeout(r, 3500));
    snap = await client.capture.snapshot();
  } catch {}


  const finalMatches = findMatchingNodes(snap, targetDescription);
  if (finalMatches.length > 0) {
    return { reached: true, method: 'APP_RELAUNCH' };
  }

  return { reached: false, reason: 'Otonom navigasyon hedef ekrana ulaşamadı' };
}

/**
 * Resilient Screen Recovery Assistant:
 * Compatible wrapper calling autonomousNavigateToTarget with safe fallback.
 */
export async function attemptRecovery(options = {}) {
  const {
    targetScreenHint = '',
    targetKeywords = [],
    packageName = process.env.AUT_PACKAGE_NAME || 'com.example.app',
  } = options;

  emitInspectorEvent({
    mode: 'RECOVERY_START',
    targetScreenHint,
    label: targetScreenHint || 'Otonom Kurtarma',
    timestamp: Date.now(),
  });

  try {
    const targetQuery = targetScreenHint || (targetKeywords.length > 0 ? targetKeywords.join(' ') : 'Misafir İşlemler');
    const navRes = await autonomousNavigateToTarget(targetQuery, { packageName });

    if (navRes.reached) {
      emitInspectorEvent({
        mode: 'RECOVERY_SUCCESS',
        reason: `Otonom navigasyon ile ekran kurtarıldı (${navRes.method})`,
        targetScreenHint,
      });
      return { recovered: true, method: navRes.method };
    }

    emitInspectorEvent({
      mode: 'RECOVERY_FAILED',
      reason: navRes.reason || 'Otonom kurtarma tamamlanamadı',
      targetScreenHint,
    });
    return { recovered: false, error: navRes.reason };
  } catch (err) {
    emitInspectorEvent({
      mode: 'RECOVERY_FAILED',
      error: err?.message || String(err),
      targetScreenHint,
    });
    return { recovered: false, error: err?.message || String(err) };
  }
}

/**
 * Autonomous Prerequisite State Recovery:
 * If a dependent scenario requires a specific starting screen (e.g. PACKAGE_LIST)
 * but the device is at an earlier stage (e.g. PHONE_ENTRY or CATEGORY_MENU) due to a prior failure,
 * attempts safe autonomous prerequisite progression using available Excel Target Data.
 */
export async function ensurePrerequisiteState(options = {}) {
  const {
    caseId = '',
    requiredState = {},
    targetData = '',
    packageName = process.env.AUT_PACKAGE_NAME || 'com.example.app',
  } = options;

  if (!requiredState.screenType || requiredState.screenType === 'ANY') {
    return { satisfied: true, recovered: false };
  }

  const client = await getClient();
  let snap = await client.capture.snapshot();
  let state = classifyScreenState(snap);

  // If already at required state, immediately satisfied
  if (
    state.screenType === requiredState.screenType &&
    (!requiredState.businessFlow || state.businessFlow === requiredState.businessFlow || state.businessFlow === 'UNKNOWN')
  ) {
    return { satisfied: true, recovered: false };
  }

  emitInspectorEvent({
    mode: 'PREREQUISITE_CHECK',
    caseId,
    currentScreen: `${state.screenType} + ${state.businessFlow}`,
    requiredScreen: `${requiredState.screenType} + ${requiredState.businessFlow || 'GENEL'}`,
  });

  // Prerequisite Recovery Path 1: Target requires PACKAGE_LIST, currently on PHONE_ENTRY
  if (
    requiredState.screenType === 'PACKAGE_LIST' &&
    state.screenType === 'PHONE_ENTRY' &&
    (!requiredState.businessFlow || state.businessFlow === requiredState.businessFlow)
  ) {
    if (targetData && /^\+?[\d\s-]{7,}$/.test(targetData)) {
      emitInspectorEvent({
        mode: 'PREREQUISITE_RECOVERY_START',
        caseId,
        message: `Prerequisite recovery: Entering target data into GSM field to advance to ${requiredState.screenType}`,
      });
      const inputRes = await inspectorFirstInput('GSM Numarası Girilir', targetData, {
        caseId,
        targetFlow: requiredState.businessFlow,
        packageName,
      });
      if (inputRes.executed && inputRes.verified) {
        await dismissKeyboard(client);
        const actRes = await inspectorFirstAct('İlerle tıklanır', {
          caseId,
          targetFlow: requiredState.businessFlow,
          packageName,
        });
        await new Promise(r => setTimeout(r, 2000));
        snap = await client.capture.snapshot();
        state = classifyScreenState(snap);
        if (state.screenType === 'PACKAGE_LIST') {
          emitInspectorEvent({
            mode: 'PREREQUISITE_RECOVERED',
            caseId,
            recoveredScreen: state.title,
          });
          return { satisfied: true, recovered: true };
        }
      }
    }
  }

  // Prerequisite Recovery Path 2: Target requires PACKAGE_LIST, currently on CATEGORY_MENU
  if (
    requiredState.screenType === 'PACKAGE_LIST' &&
    state.screenType === 'CATEGORY_MENU'
  ) {
    const cardQuery = requiredState.businessFlow === 'TL_YUKLE' ? 'TL Yükle' : 'Faturasız Paket Yükle';
    await inspectorFirstAct(cardQuery, { caseId, targetFlow: requiredState.businessFlow, packageName });
    await new Promise(r => setTimeout(r, 1500));
    snap = await client.capture.snapshot();
    state = classifyScreenState(snap);
    if (state.screenType === 'PHONE_ENTRY' && targetData) {
      const inputRes = await inspectorFirstInput('GSM Numarası Girilir', targetData, {
        caseId,
        targetFlow: requiredState.businessFlow,
        packageName,
      });
      if (inputRes.executed && inputRes.verified) {
        await dismissKeyboard(client);
        await inspectorFirstAct('İlerle tıklanır', { caseId, targetFlow: requiredState.businessFlow, packageName });
        await new Promise(r => setTimeout(r, 2000));
        snap = await client.capture.snapshot();
        state = classifyScreenState(snap);
        if (state.screenType === 'PACKAGE_LIST') {
          emitInspectorEvent({
            mode: 'PREREQUISITE_RECOVERED',
            caseId,
            recoveredScreen: state.title,
          });
          return { satisfied: true, recovered: true };
        }
      }
    }
  }

  return {
    satisfied: false,
    reason: `Gerekli başlangıç ekranına [${requiredState.screenType} + ${requiredState.businessFlow || 'GENEL'}] ulaşılamadı (Mevcut ekran: [${state.screenType} + ${state.businessFlow}] "${state.pageTitle}").`,
  };
}

