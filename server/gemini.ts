import { GoogleGenAI, Type } from '@google/genai';
import type { VerificationResult, CodeExecutionTrace, GroundingCitation, AttachmentPayload } from './types.js';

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
    resolvedClaim: { type: Type.STRING, description: 'The exact scientific/mathematical claim being verified (extracted from image/PDF if provided)' },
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
        mode: {
          type: Type.STRING,
          enum: ['curve', 'discrete_map', 'phase', 'convergence'],
          description: 'Use "discrete_map" for iterative recurrence/chaos/gradient descent (x_{n+1} = f(x)), otherwise "curve".',
        },
        xLabel: { type: Type.STRING },
        yLabel: { type: Type.STRING },
        xMin: { type: Type.NUMBER },
        xMax: { type: Type.NUMBER },
        initialX: { type: Type.NUMBER, description: 'For discrete_map only: starting value x_0 (e.g. 0.2 or 1.0)' },
        steps: { type: Type.NUMBER, description: 'For discrete_map only: number of iterations (e.g. 50)' },
        primaryExpr: {
          type: Type.STRING,
          description: 'Pure JS math expression in x and parameter keys plus Math.*. For discrete_map this is x_{n+1} = f(x), e.g. "r * x * (1 - x)" or "x - e * l * x".',
        },
        secondaryExpr: { type: Type.STRING },
        secondaryLabel: { type: Type.STRING },
        highlightX: { type: Type.NUMBER },
        highlightLabel: { type: Type.STRING },
        parameters: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              key: { type: Type.STRING, description: 'Single lowercase letter like a, b, r, d, w, k, e, l' },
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
  required: ['resolvedClaim', 'domain', 'overallVerdict', 'confidence', 'summary', 'subclaims', 'simulation'],
};

async function runCodeVerification(
  ai: GoogleGenAI,
  claim: string,
  attachment?: AttachmentPayload
): Promise<{ trace?: CodeExecutionTrace; model: string }> {
  const prompt = `You are a rigorous computational scientist. Write a concise Python script using only standard library + math/numpy/sympy (if available, fallback to math) to numerically or symbolically test this scientific claim and search for counterexamples or boundary regimes.

Claim: "${claim || 'Extract the main scientific or mathematical claim from the attached image/document and verify it.'}"

Execute the Python code and print concrete numeric results, edge cases, or a counterexample. Keep code under 25 lines.`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [{ text: prompt }];
  if (attachment?.data && attachment?.mimeType) {
    parts.push({ inlineData: { mimeType: attachment.mimeType, data: attachment.data } });
  }

  try {
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: CODE_EXEC_MODEL,
        contents: [{ role: 'user', parts }],
        config: {
          tools: [{ codeExecution: {} }],
        },
      })
    );

    const outParts = response.candidates?.[0]?.content?.parts ?? [];
    let code = '';
    let output = '';
    let outcome = 'OUTCOME_OK';

    for (const p of outParts) {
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
        model: CODE_EXEC_MODEL,
      };
    }
  } catch {
    // Non-fatal
  }
  return { trace: undefined, model: CODE_EXEC_MODEL };
}

async function runLiteratureGrounding(ai: GoogleGenAI, claim: string): Promise<GroundingCitation[]> {
  if (!claim || claim.length < 8) return [];
  try {
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: FAST_MODEL,
        contents: `Find 2-3 authoritative scientific or mathematical references (arXiv, Wikipedia, textbooks, or peer-reviewed papers) relevant to this claim: "${claim}". Respond in one short sentence.`,
        config: {
          tools: [{ googleSearch: {} }],
        },
      })
    );

    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const seen = new Set<string>();
    const citations: GroundingCitation[] = [];
    for (const ch of chunks) {
      const uri = ch.web?.uri;
      const title = ch.web?.title;
      if (uri && title && !seen.has(uri)) {
        seen.add(uri);
        citations.push({ title, uri });
      }
      if (citations.length >= 4) break;
    }
    return citations;
  } catch {
    return [];
  }
}

export async function verifyScientificClaim(
  claim: string,
  attachment?: AttachmentPayload
): Promise<VerificationResult> {
  const started = Date.now();
  const ai = getClient();
  const modelsUsed: string[] = [FAST_MODEL];

  const userParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    {
      text: `Analyze this scientific or mathematical claim with extreme rigor.
${attachment ? 'An image or PDF document is attached: extract any equation, figure, or claim from it and combine it with the user note below.' : ''}
User claim / note: "${claim || '(Read directly from attached media)'}"

Decompose into 3-4 atomic subclaims, evaluate each as verified, refuted, or conditional, and design an interactive 2D simulation:
- If the claim is about an iterative map, recurrence, chaos, or gradient descent (e.g. logistic map x_{n+1} = r*x*(1-x), or gradient descent x_{n+1} = x - e*l*x), set mode = "discrete_map", set primaryExpr to the recurrence f(x), and set initialX and steps (e.g. 50).
- Otherwise set mode = "curve" and primaryExpr to y = f(x).
- Use ONLY variable x, your single-letter parameter keys, numbers, and standard Math.* functions. Never use loops or semicolons.`,
    },
  ];

  if (attachment?.data && attachment?.mimeType) {
    userParts.push({ inlineData: { mimeType: attachment.mimeType, data: attachment.data } });
  }

  const [codeResult, structuredResponse, citations] = await Promise.all([
    runCodeVerification(ai, claim, attachment),
    withRetry(() =>
      ai.models.generateContent({
        model: FAST_MODEL,
        contents: [{ role: 'user', parts: userParts }],
        config: {
          responseMimeType: 'application/json',
          responseSchema: verificationSchema,
          temperature: 0.2,
        },
      })
    ),
    runLiteratureGrounding(ai, claim),
  ]);

  if (codeResult.trace && !modelsUsed.includes(codeResult.model)) {
    modelsUsed.push(codeResult.model);
  }

  const parsed = JSON.parse(structuredResponse.text ?? '{}');
  const resolvedClaim = parsed.resolvedClaim || claim;

  // If claim came purely from an image/PDF, run quick literature grounding on the extracted claim
  const finalCitations =
    citations.length > 0 ? citations : await runLiteratureGrounding(ai, resolvedClaim);

  return {
    claim: resolvedClaim,
    extractedFromMedia: Boolean(attachment),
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
      initialX: Number.isFinite(parsed.simulation?.initialX) ? parsed.simulation.initialX : 0.2,
      steps: Number.isFinite(parsed.simulation?.steps) ? Math.min(120, Math.max(15, parsed.simulation.steps)) : 50,
      primaryExpr: parsed.simulation?.primaryExpr || 'Math.sin(x)',
      secondaryExpr: parsed.simulation?.secondaryExpr || undefined,
      secondaryLabel: parsed.simulation?.secondaryLabel || undefined,
      parameters: Array.isArray(parsed.simulation?.parameters) ? parsed.simulation.parameters : [],
      highlightX: Number.isFinite(parsed.simulation?.highlightX) ? parsed.simulation.highlightX : undefined,
      highlightLabel: parsed.simulation?.highlightLabel || undefined,
    },
    codeExecution: codeResult.trace,
    citations: finalCitations,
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
            regime: { type: Type.STRING },
            insight: { type: Type.STRING },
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

export async function repairScientificClaim(
  claim: string,
  counterexample: string,
  summary: string
): Promise<{ repairedClaim: string; rationale: string; model: string }> {
  const ai = getClient();
  const response = await withRetry(() =>
    ai.models.generateContent({
      model: FAST_MODEL,
      contents: `A scientific/mathematical claim was refuted or found conditional.
Original claim: "${claim}"
Verification summary: "${summary}"
Counterexample / boundary: "${counterexample}"

Propose a tightly repaired, mathematically/scientifically accurate version of the claim that adds the exact domain restrictions or boundary conditions so it becomes strictly true.`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            repairedClaim: { type: Type.STRING, description: 'The repaired, strictly true scientific claim in 1-2 crisp sentences' },
            rationale: { type: Type.STRING, description: '1 sentence explaining what boundary condition fixed the counterexample' },
          },
          required: ['repairedClaim', 'rationale'],
        },
        temperature: 0.15,
      },
    })
  );

  const parsed = JSON.parse(response.text ?? '{}');
  return {
    repairedClaim: parsed.repairedClaim || claim,
    rationale: parsed.rationale || 'Added boundary conditions.',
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
