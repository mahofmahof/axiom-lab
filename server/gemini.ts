import { GoogleGenAI, Type } from '@google/genai';
import type { VerificationResult, CodeExecutionTrace } from './types.js';

const FAST_MODEL = 'gemini-3.5-flash-lite';
const CODE_EXEC_MODEL = 'gemini-3.5-flash-lite';
const TTS_MODEL = 'gemini-3.8-flash-tts';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY || process.env.MAHOF_GEMINI_API;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({ apiKey });
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const msg = String(err);
      const isRetryable = msg.includes('429') || msg.includes('503') || msg.includes('RESOURCE_EXHAUSTED');
      if (!isRetryable || attempt === maxRetries) break;
      const delay = Math.min(4000, 600 * 2 ** attempt + Math.random() * 400);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

const verificationSchema = {
  type: Type.OBJECT,
  properties: {
    domain: { type: Type.STRING, description: 'Scientific discipline, e.g. Physics, Mathematics, Biology, Computer Science' },
    overallVerdict: { type: Type.STRING, enum: ['verified', 'refuted', 'conditional'] },
    confidence: { type: Type.NUMBER, description: '0 to 100' },
    summary: { type: Type.STRING, description: 'Clear 2-3 sentence scientific verdict in plain English' },
    counterexampleSummary: { type: Type.STRING, description: 'Concrete counterexample or boundary condition where the claim breaks, if any' },
    subclaims: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          statement: { type: Type.STRING },
          verdict: { type: Type.STRING, enum: ['verified', 'refuted', 'conditional'] },
          evidence: { type: Type.STRING },
          counterexample: { type: Type.STRING },
        },
        required: ['id', 'statement', 'verdict', 'evidence'],
      },
    },
    simulation: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        mode: { type: Type.STRING, enum: ['curve', 'phase', 'bifurcation', 'convergence'] },
        xLabel: { type: Type.STRING },
        yLabel: { type: Type.STRING },
        xMin: { type: Type.NUMBER },
        xMax: { type: Type.NUMBER },
        primaryExpr: {
          type: Type.STRING,
          description: 'Pure JavaScript math expression using x and parameter keys, plus Math.* functions (e.g. "Math.exp(-d * x) * Math.cos(w * x)"). Must evaluate to a finite number.',
        },
        secondaryExpr: {
          type: Type.STRING,
          description: 'Optional comparison curve expression using x and parameter keys, e.g. upper bound or claimed approximation',
        },
        secondaryLabel: { type: Type.STRING },
        highlightX: { type: Type.NUMBER, description: 'Optional x value of a critical point or counterexample' },
        highlightLabel: { type: Type.STRING },
        parameters: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              key: { type: Type.STRING, description: 'Single lowercase letter like a, b, r, d, w, k' },
              label: { type: Type.STRING },
              min: { type: Type.NUMBER },
              max: { type: Type.NUMBER },
              step: { type: Type.NUMBER },
              defaultValue: { type: Type.NUMBER },
              unit: { type: Type.STRING },
            },
            required: ['key', 'label', 'min', 'max', 'step', 'defaultValue'],
          },
        },
      },
      required: ['title', 'subtitle', 'mode', 'xLabel', 'yLabel', 'xMin', 'xMax', 'primaryExpr', 'parameters'],
    },
  },
  required: ['domain', 'overallVerdict', 'confidence', 'summary', 'subclaims', 'simulation'],
};

async function runCodeVerification(ai: GoogleGenAI, claim: string): Promise<{ trace?: CodeExecutionTrace; model: string }> {
  const prompt = `You are a rigorous computational scientist. Write a concise Python script using only standard library + math/numpy/sympy (if available, fallback to math) to numerically or symbolically test this scientific claim and search for counterexamples or boundary regimes.

Claim: "${claim}"

Execute the Python code and print concrete numeric results, edge cases, or a counterexample. Keep code under 25 lines.`;

  for (const model of [CODE_EXEC_MODEL, FAST_MODEL]) {
    try {
      const response = await withRetry(() =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            tools: [{ codeExecution: {} }],
            ...(model === CODE_EXEC_MODEL ? { thinkingConfig: { thinkingBudget: 512 } } : {}),
          },
        })
      );

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      let code = '';
      let output = '';
      let outcome = 'OUTCOME_OK';

      for (const p of parts) {
        if (p.executableCode?.code) {
          code += (code ? '\n' : '') + p.executableCode.code;
        }
        if (p.codeExecutionResult?.output) {
          output += (output ? '\n' : '') + p.codeExecutionResult.output;
          outcome = p.codeExecutionResult.outcome || outcome;
        }
      }

      if (code || output) {
        return {
          trace: {
            language: 'python',
            code: code.trim(),
            output: output.trim() || '(no stdout)',
            outcome,
          },
          model,
        };
      }
    } catch {
      // Fallback to next model
    }
  }
  return { trace: undefined, model: FAST_MODEL };
}

export async function verifyScientificClaim(claim: string): Promise<VerificationResult> {
  const started = Date.now();
  const ai = getClient();
  const modelsUsed: string[] = [];

  // Run computational code execution in parallel with fast structural decomposition
  const [codeResult, structuredResponse] = await Promise.all([
    runCodeVerification(ai, claim),
    withRetry(() =>
      ai.models.generateContent({
        model: FAST_MODEL,
        contents: `Analyze this scientific or mathematical claim with extreme rigor.
Decompose it into 3-4 atomic subclaims, evaluate each as verified, refuted, or conditional, and design an interactive 2D mathematical simulation (using clean JavaScript Math.* expressions in variable x and 2-3 tunable parameters) so a researcher can visually explore the phenomenon and see where it holds or breaks.

Claim: "${claim}"

Rules for simulation expressions:
- Use ONLY variable x, your parameter keys (single lowercase letters like a, r, d, w, k), numbers, and standard Math.* functions (Math.sin, Math.cos, Math.exp, Math.log, Math.sqrt, Math.abs, Math.pow, Math.PI).
- Never use loops, semicolons, or undefined variables.
- Ensure xMin < xMax and parameters have sensible min < defaultValue < max.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: verificationSchema,
          temperature: 0.2,
        },
      })
    ),
  ]);

  modelsUsed.push(FAST_MODEL);
  if (codeResult.trace && !modelsUsed.includes(codeResult.model)) {
    modelsUsed.push(codeResult.model);
  }

  const rawText = structuredResponse.text ?? '{}';
  const parsed = JSON.parse(rawText);

  return {
    claim,
    domain: parsed.domain || 'General Science',
    overallVerdict: parsed.overallVerdict || 'conditional',
    confidence: Math.max(0, Math.min(100, Number(parsed.confidence ?? 80))),
    summary: parsed.summary || 'Analysis completed.',
    counterexampleSummary: parsed.counterexampleSummary || undefined,
    subclaims: Array.isArray(parsed.subclaims) ? parsed.subclaims : [],
    simulation: {
      title: parsed.simulation?.title || 'Interactive Model',
      subtitle: parsed.simulation?.subtitle || 'Adjust parameters to test regime boundaries',
      mode: parsed.simulation?.mode || 'curve',
      xLabel: parsed.simulation?.xLabel || 'x',
      yLabel: parsed.simulation?.yLabel || 'f(x)',
      xRange: [
        Number.isFinite(parsed.simulation?.xMin) ? parsed.simulation.xMin : 0,
        Number.isFinite(parsed.simulation?.xMax) ? parsed.simulation.xMax : 10,
      ],
      primaryExpr: parsed.simulation?.primaryExpr || 'Math.sin(x)',
      secondaryExpr: parsed.simulation?.secondaryExpr || undefined,
      secondaryLabel: parsed.simulation?.secondaryLabel || undefined,
      parameters: Array.isArray(parsed.simulation?.parameters) ? parsed.simulation.parameters : [],
      highlightX: Number.isFinite(parsed.simulation?.highlightX) ? parsed.simulation.highlightX : undefined,
      highlightLabel: parsed.simulation?.highlightLabel || undefined,
    },
    codeExecution: codeResult.trace,
    modelsUsed,
    latencyMs: Date.now() - started,
    cached: false,
  };
}

export async function analyzeRegimeShift(
  claim: string,
  parameters: Record<string, number>
): Promise<{ insight: string; regime: string; model: string }> {
  const ai = getClient();
  const response = await withRetry(() =>
    ai.models.generateContent({
      model: FAST_MODEL,
      contents: `A scientist is interactively tuning parameters for this claim: "${claim}".
Current parameter values: ${JSON.stringify(parameters)}.
In 2 crisp sentences, explain what physical/mathematical regime these exact parameter values place the system in, and whether the original claim still holds or breaks here.`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            regime: { type: Type.STRING, description: 'Short 2-4 word regime name, e.g. Overdamped Decay or Chaotic Regime' },
            insight: { type: Type.STRING, description: '2 crisp sentences explaining the behavior at these parameter values' },
          },
          required: ['regime', 'insight'],
        },
        temperature: 0.2,
      },
    })
  );

  const parsed = JSON.parse(response.text ?? '{}');
  return {
    regime: parsed.regime || 'Active Regime',
    insight: parsed.insight || 'Parameters updated.',
    model: FAST_MODEL,
  };
}

export async function synthesizeVerdictAudio(text: string): Promise<{ audioBase64: string; mimeType: string; model: string }> {
  const ai = getClient();
  const response = await withRetry(() =>
    ai.models.generateContent({
      model: TTS_MODEL,
      contents: `Read this concise scientific verification summary clearly and calmly like a research colleague:\n\n${text.slice(0, 600)}`,
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Kore' },
          },
        },
      },
    })
  );

  const parts = response.candidates?.[0]?.content?.parts ?? [];
  for (const p of parts) {
    if (p.inlineData?.data) {
      return {
        audioBase64: p.inlineData.data,
        mimeType: p.inlineData.mimeType || 'audio/L16;rate=24000',
        model: TTS_MODEL,
      };
    }
  }
  throw new Error('No audio returned from Gemini TTS.');
}
