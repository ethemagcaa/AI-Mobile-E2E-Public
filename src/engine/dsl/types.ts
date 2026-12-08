import { z } from 'zod';

// --- 1. Target Types & Enums ---
export const TargetKindEnum = z.enum([
  'TEXT',
  'BUTTON',
  'ICON',
  'INPUT',
  'CARD',
  'LIST_ITEM',
  'TAB',
  'DIALOG_ACTION',
  'TOGGLE',
  'NAVIGATION',
]);
export type TargetKind = z.infer<typeof TargetKindEnum>;

export const SemanticRoleEnum = z.enum([
  'CLOSE',
  'BACK',
  'SEARCH',
  'SUBMIT',
  'CANCEL',
  'CONFIRM',
  'MENU',
  'SHARE',
  'MORE',
  'ADD',
  'DELETE',
  'EDIT',
  'SETTINGS',
  'NEXT',
  'NONE',
]);
export type SemanticRole = z.infer<typeof SemanticRoleEnum>;

export const RegionEnum = z.enum([
  'TOP_LEFT',
  'TOP',
  'TOP_RIGHT',
  'CENTER',
  'BOTTOM_LEFT',
  'BOTTOM',
  'BOTTOM_RIGHT',
  'ANY',
]);
export type Region = z.infer<typeof RegionEnum>;

export const TargetSchema = z.object({
  kind: TargetKindEnum,
  role: SemanticRoleEnum.default('NONE'),
  label: z.string().optional(),
  synonyms: z.array(z.string()).optional(),
  region: RegionEnum.default('ANY'),
  container: z.string().optional(),
  screenContext: z.string().optional(),
  inDialog: z.boolean().optional(),
});
export type Target = z.infer<typeof TargetSchema>;

// --- 2. Explore Strategy ---
export const ExploreNoneSchema = z.object({
  mode: z.literal('NONE'),
});

export const ExploreContainerSchema = z.object({
  mode: z.literal('SCROLL_CONTAINER'),
  direction: z.enum(['HORIZONTAL', 'VERTICAL', 'AUTO']),
  maxSwipes: z.number().int().min(1).max(20).default(6),
});

export const ExploreScreenSchema = z.object({
  mode: z.literal('SCROLL_SCREEN'),
  direction: z.enum(['DOWN', 'UP']),
  maxSwipes: z.number().int().min(1).max(20).default(5),
});

export const ExploreSchema = z.discriminatedUnion('mode', [
  ExploreNoneSchema,
  ExploreContainerSchema,
  ExploreScreenSchema,
]);
export type Explore = z.infer<typeof ExploreSchema>;

// --- 3. Expect Items ---
export const ExpectTextVisibleSchema = z.object({
  type: z.literal('TEXT_VISIBLE'),
  text: z.string(),
  synonyms: z.array(z.string()).optional(),
});

export const ExpectTextGoneSchema = z.object({
  type: z.literal('TEXT_GONE'),
  text: z.string(),
});

export const ExpectDialogVisibleSchema = z.object({
  type: z.literal('DIALOG_VISIBLE'),
  titleContains: z.string().optional(),
});

export const ExpectScreenTitleSchema = z.object({
  type: z.literal('SCREEN_TITLE'),
  text: z.string(),
});

export const ExpectElementVisibleSchema = z.object({
  type: z.literal('ELEMENT_VISIBLE'),
  target: TargetSchema,
});

export const ExpectAppInForegroundSchema = z.object({
  type: z.literal('APP_IN_FOREGROUND'),
});

export const ExpectVisualCheckSchema = z.object({
  type: z.literal('VISUAL_CHECK'),
  question: z.string(),
});

export const ExpectSchema = z.discriminatedUnion('type', [
  ExpectTextVisibleSchema,
  ExpectTextGoneSchema,
  ExpectDialogVisibleSchema,
  ExpectScreenTitleSchema,
  ExpectElementVisibleSchema,
  ExpectAppInForegroundSchema,
  ExpectVisualCheckSchema,
]);
export type Expect = z.infer<typeof ExpectSchema>;

// --- 4. Steps ---
export const StepLaunchAppSchema = z.object({
  op: z.literal('LAUNCH_APP'),
  fresh: z.boolean().default(false),
});

export const StepTapSchema = z.object({
  op: z.literal('TAP'),
  target: TargetSchema,
  explore: ExploreSchema.default({ mode: 'NONE' }),
});

export const StepTypeSchema = z.object({
  op: z.literal('TYPE'),
  target: TargetSchema,
  value: z.string().min(1, 'TYPE value cannot be empty'),
  explore: ExploreSchema.default({ mode: 'NONE' }),
});

export const StepSwipeSchema = z.object({
  op: z.literal('SWIPE'),
  container: z.string().optional(),
  direction: z.enum(['LEFT', 'RIGHT', 'UP', 'DOWN']),
});

export const StepBackSchema = z.object({
  op: z.literal('BACK'),
});

export const StepWaitForSchema = z.object({
  op: z.literal('WAIT_FOR'),
  expect: z.array(ExpectSchema).default([]),
  timeoutMs: z.number().int().min(500).max(60000).default(5000),
});

export const StepHideKeyboardSchema = z.object({
  op: z.literal('HIDE_KEYBOARD'),
});

export const StepSelectAnySchema = z.object({
  op: z.literal('SELECT_ANY'),
  target: TargetSchema.optional(),
  container: z.string().optional(),
});

export const StepSchema = z.discriminatedUnion('op', [
  StepLaunchAppSchema,
  StepTapSchema,
  StepTypeSchema,
  StepSwipeSchema,
  StepBackSchema,
  StepWaitForSchema,
  StepHideKeyboardSchema,
  StepSelectAnySchema,
]);
export type Step = z.infer<typeof StepSchema>;

// --- 5. CompiledCase & CompiledPlan ---
export const CompiledCaseSchema = z.object({
  id: z.string(),
  title: z.string(),
  source: z.object({
    stepText: z.string(),
    expectedText: z.string(),
  }),
  precondition: z.array(ExpectSchema).default([]),
  steps: z.array(StepSchema),
  expect: z.array(ExpectSchema),
  dependsOn: z.array(z.string()).optional(),
  startFrom: z.enum(['ANA_EKRAN', 'ÖNCEKİ_CASE']).optional(),
  confidence: z.number().min(0).max(1),
  notes: z.string().optional(),
  exclusionCategory: z.string().optional(),
  exclusionReason: z.string().optional(),
  status: z.string().optional(), // 'HAZIR' | 'VERİ GEREKLİ' | 'MANUEL' | 'DESTEKLENMİYOR' | 'ÇIKARILDI'
  targetDataText: z.string().optional(),
  dataKeys: z.array(z.string()).optional(),
  dataBindings: z.record(z.string(), z.string()).optional(),
  compiledWith: z.object({
    model: z.string(),
    promptVersion: z.string(),
  }).default({ model: 'gemini-flash-latest', promptVersion: '1.0' }),
});
export type CompiledCase = z.infer<typeof CompiledCaseSchema>;

export const CompiledPlanSchema = z.object({
  version: z.literal('1.0').default('1.0'),
  hash: z.string(),
  compiledAt: z.string(),
  model: z.string(),
  cases: z.array(CompiledCaseSchema),
});
export type CompiledPlan = z.infer<typeof CompiledPlanSchema>;

/**
 * Converts a case ID like "NON LOGİN#1" or "GENERIC_SETTINGS#1" to an ASCII slug like "non-login-01".
 */
export function slugifyCaseId(id: string): string {
  const trMap: Record<string, string> = {
    'ı': 'i', 'İ': 'i', 'ğ': 'g', 'Ğ': 'g', 'ü': 'u', 'Ü': 'u',
    'ş': 's', 'Ş': 's', 'ö': 'o', 'Ö': 'o', 'ç': 'c', 'Ç': 'c',
  };
  let clean = id.split('').map((char) => trMap[char] || char).join('');

  // Replace "#" followed by digits with padded 2-digit number (e.g. #1 -> -01)
  clean = clean.replace(/#(\d+)/g, (_, num) => `-${num.padStart(2, '0')}`);

  // Lowercase, replace non-alphanumeric with hyphen, collapse duplicate hyphens
  return clean
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

