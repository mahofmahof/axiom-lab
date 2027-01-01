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
  mode: 'curve' | 'discrete_map' | 'phase' | 'convergence';
  xLabel: string;
  yLabel: string;
  xRange: [number, number];
  /** For curve/convergence/phase: y = f(x). For discrete_map: x_{n+1} = f(x) starting from initialX */
  primaryExpr: string;
  secondaryExpr?: string;
  secondaryLabel?: string;
  initialX?: number;
  steps?: number;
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

export interface GroundingCitation {
  title: string;
  uri: string;
}

export interface AttachmentPayload {
  mimeType: string;
  data: string; // base64 without data: prefix
  name?: string;
}

export interface VerificationResult {
  claim: string;
  extractedFromMedia?: boolean;
  domain: string;
  overallVerdict: VerdictStatus;
  confidence: number;
  summary: string;
  counterexampleSummary?: string;
  subclaims: AtomicSubclaim[];
  simulation: SimulationSpec;
  codeExecution?: CodeExecutionTrace;
  citations: GroundingCitation[];
  modelsUsed: string[];
  latencyMs: number;
  cached: boolean;
}
