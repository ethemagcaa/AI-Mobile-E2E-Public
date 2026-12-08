export interface TestStep {
  action: string;
  expected: string;
  screen?: string;
  nextScreen?: string;
  isFailTrigger?: boolean;
}

export interface TestCase {
  id: string;
  title: string;
  steps: TestStep[];
  status: 'waiting' | 'running' | 'pass' | 'fail' | 'blocked' | 'skipped';
}

export interface RecentRun {
  id: string;
  app: string;
  version: string;
  pass: number;
  fail: number;
  blocked: number;
  duration: string;
  date: string;
}

export interface AiAnalysisState {
  phase: 'SCANNING' | 'ANALYZING' | 'EXECUTING' | 'VERIFYING' | 'SCROLLING' | 'ERROR' | 'RECOVERING' | 'IDLE';
  msg: string;
  action?: string;
  target?: string;
  actual?: string;
  confidence?: number;
  showTap?: boolean;
}
