import { createGeminiClient, getGeminiModel } from '../../config/aiConfig';
import { Expect } from '../dsl/types';
import { ScreenSnapshot } from '../resolver/types';
import { telemetryService } from '../../services/agent/telemetryService';

export interface VisualVerifyResult {
  pass: boolean;
  confidence: number;
  reason: string;
}

/**
 * Visual Verifier for hybrid Android screens containing opaque WebViews or custom canvas views.
 * Evaluates Expect criteria (e.g. TEXT_VISIBLE, DIALOG_VISIBLE, SCREEN_TITLE, VISUAL_CHECK)
 * visually against the actual screenshot.
 *
 * NOTE: Prepared for runner integration per ENGINE_DESIGN.md.
 */
export async function verifyExpectVisual(
  expectItem: Expect,
  snapshot: ScreenSnapshot,
  options?: {
    aiClient?: any;
    model?: string;
  }
): Promise<VisualVerifyResult> {
  const screenshotBase64 = snapshot.screenshotBase64;
  if (!screenshotBase64 && !snapshot.screenshotPath) {
    return {
      pass: false,
      confidence: 0,
      reason: 'VERIFY_FAILED: Screenshot not available in snapshot for visual verification.',
    };
  }

  const aiClient = options?.aiClient || createGeminiClient();
  if (!aiClient) {
    return {
      pass: false,
      confidence: 0,
      reason: 'VERIFY_FAILED: Gemini API key not configured for visual verification.',
    };
  }

  const modelName = options?.model || getGeminiModel();
  const cleanBase64 = (screenshotBase64 || '').replace(/^data:image\/[a-zA-Z]+;base64,/, '');

  let question = '';
  switch (expectItem.type) {
    case 'TEXT_VISIBLE':
      question = `Is the text "${expectItem.text}"${expectItem.synonyms?.length ? ` or any of its synonyms [${expectItem.synonyms.join(', ')}]` : ''} clearly visible and readable anywhere on the screen (including inside WebViews)?`;
      break;
    case 'TEXT_GONE':
      question = `Is the text "${expectItem.text}" completely ABSENT / NOT visible on the screen?`;
      break;
    case 'DIALOG_VISIBLE':
      question = `Is a modal dialog, confirmation popup, or alert window${expectItem.titleContains ? ` containing "${expectItem.titleContains}"` : ''} visible on the screen?`;
      break;
    case 'SCREEN_TITLE':
      question = `Is the screen title or header text "${expectItem.text}" visible at the top of the screen?`;
      break;
    case 'ELEMENT_VISIBLE':
      question = `Is the UI element (${expectItem.target.kind}, role: ${expectItem.target.role || 'NONE'}, label: "${expectItem.target.label || ''}") visible on the screen?`;
      break;
    case 'VISUAL_CHECK':
      question = expectItem.question;
      break;
    default:
      question = `Is the expectation (${JSON.stringify(expectItem)}) satisfied visually on the screen?`;
      break;
  }

  const prompt = `You are an automated Android test verification agent.
Evaluate the following test expectation against the provided screenshot:

Expectation:
${question}

Screen Package: ${snapshot.packageName}
Screen Dimensions: ${snapshot.screen.w} x ${snapshot.screen.h}

Return JSON with this exact structure:
{
  "pass": boolean,
  "confidence": number between 0.0 and 1.0,
  "reason": "concise explanation of why the expectation is met or not"
}`;

  const t0 = Date.now();
  try {
    const response = await aiClient.models.generateContent({
      model: modelName,
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: 'image/png',
                data: cleanBase64,
              },
            },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            pass: { type: 'BOOLEAN' },
            confidence: { type: 'NUMBER' },
            reason: { type: 'STRING' },
          },
          required: ['pass', 'confidence', 'reason'],
        },
      },
    });

    const latency = Date.now() - t0;
    telemetryService.recordAiCall({
      inputTokens: response.usageMetadata?.promptTokenCount || 0,
      outputTokens: response.usageMetadata?.candidatesTokenCount || 0,
      latencyMs: latency,
    });

    const parsed: VisualVerifyResult = JSON.parse(response.text?.trim() || '{}');
    return {
      pass: !!parsed.pass,
      confidence: parsed.confidence || 0,
      reason: parsed.reason || (parsed.pass ? 'VISUAL_VERIFY_PASS' : 'VISUAL_VERIFY_FAIL'),
    };
  } catch (err: any) {
    return {
      pass: false,
      confidence: 0,
      reason: `VISUAL_VERIFY_ERROR: ${err.message || err}`,
    };
  }
}
