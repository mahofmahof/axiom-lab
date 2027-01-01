export type VerdictStatus = 'verified' | 'refuted' | 'conditional';

export interface AtomicSubclaim {
  id: string;
  statement: string;
  verdict: VerdictStatus;
  evidence: string;
  counterexample?: string;
}

export interface SimulationParameter {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit?: string;
}

export interface SimulationSpec {
  title: string;
  subtitle: string;
  mode: 'curve' | 'phase' | 'bifurcation' | 'convergence';
  xLabel: string;
  yLabel: string;
  xRange: [number, number];
  /** Safe JS-evaluable math expression using x and parameter keys (e.g. "a * x * (1 - x)") */
  primaryExpr: string;
  /** Optional secondary comparison curve (e.g. theoretical bound or claimed curve) */
  secondaryExpr?: string;
  secondaryLabel?: string;
  parameters: SimulationParameter[];
  highlightX?: number;
  highlightLabel?: string;
}

export interface CodeExecutionTrace {
  language: string;
  code: string;
  output: string;
  outcome: string;
}

export interface VerificationResult {
  claim: string;
  domain: string;
  overallVerdict: VerdictStatus;
  confidence: number;
  summary: string;
  counterexampleSummary?: string;
  subclaims: AtomicSubclaim[];
  simulation: SimulationSpec;
  codeExecution?: CodeExecutionTrace;
  modelsUsed: string[];
  latencyMs: number;
  cached: boolean;
}
