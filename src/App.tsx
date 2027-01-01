import React, { useEffect, useState } from 'react';
import { Play, Volume2, RefreshCw, Terminal, CheckCircle2, XCircle, AlertTriangle, Sliders } from 'lucide-react';
import type { VerificationResult, VerdictStatus } from '../server/types';
import { CLAIM_PRESETS } from './presets';
import { SimulationCanvas } from './components/SimulationCanvas';

function verdictLabel(v: VerdictStatus): string {
  if (v === 'verified') return 'Verified';
  if (v === 'refuted') return 'Refuted';
  return 'Conditional';
}

function pcmBase64ToWavUrl(base64: string, sampleRate = 24000): string {
  const binary = atob(base64);
  const pcmLen = binary.length;
  const buffer = new ArrayBuffer(44 + pcmLen);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmLen, true);
  const bytes = new Uint8Array(buffer, 44);
  for (let i = 0; i < pcmLen; i++) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

export const App: React.FC = () => {
  const [claim, setClaim] = useState(CLAIM_PRESETS[0].claim);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [params, setParams] = useState<Record<string, number>>({});
  const [regimeLoading, setRegimeLoading] = useState(false);
  const [regimeInsight, setRegimeInsight] = useState<{ regime: string; insight: string } | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [apiReady, setApiReady] = useState<boolean | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setApiReady(Boolean(d.geminiConfigured)))
      .catch(() => setApiReady(false));
  }, []);

  const runVerification = async (targetClaim?: string) => {
    const text = (targetClaim ?? claim).trim();
    if (text.length < 8) {
      setError('Enter a scientific or mathematical claim (at least 8 characters).');
      return;
    }
    setLoading(true);
    setError(null);
    setRegimeInsight(null);
    try {
      const res = await fetch('/api/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claim: text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Verification request failed.');
      setResult(data as VerificationResult);
      const initParams: Record<string, number> = {};
      for (const p of data.simulation?.parameters ?? []) {
        initParams[p.key] = p.defaultValue;
      }
      setParams(initParams);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unexpected error.');
    } finally {
      setLoading(false);
    }
  };

  const handleAnalyzeRegime = async () => {
    if (!result) return;
    setRegimeLoading(true);
    try {
      const res = await fetch('/api/mutate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claim: result.claim, parameters: params }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Regime analysis failed.');
      setRegimeInsight({ regime: data.regime, insight: data.insight });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Regime analysis failed.');
    } finally {
      setRegimeLoading(false);
    }
  };

  const handleSpeak = async () => {
    if (!result || speaking) return;
    setSpeaking(true);
    try {
      const speechText = `${result.overallVerdict} claim in ${result.domain}. ${result.summary} ${
        result.counterexampleSummary ? `Counterexample: ${result.counterexampleSummary}` : ''
      }`;
      const res = await fetch('/api/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: speechText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'TTS failed');
      const url = data.mimeType?.includes('L16')
        ? pcmBase64ToWavUrl(data.audioBase64)
        : `data:${data.mimeType};base64,${data.audioBase64}`;
      const audio = new Audio(url);
      audio.onended = () => setSpeaking(false);
      audio.onerror = () => setSpeaking(false);
      await audio.play();
    } catch {
      setSpeaking(false);
    }
  };

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <h1 className="brand-name">AxiomLab</h1>
          <span className="brand-sub">Interactive scientific claim &amp; counterexample bench</span>
        </div>
        <div className="status-pill">
          <span className={`status-dot ${apiReady === false ? 'offline' : ''}`} />
          <span>{apiReady === null ? 'Checking Gemini API…' : apiReady ? 'Gemini API live' : 'API key missing'}</span>
        </div>
      </header>

      <main className="workbench">
        <section className="bench-left">
          <div>
            <label htmlFor="claim-box" className="composer-label">
              Scientific or mathematical claim to test
            </label>
            <textarea
              id="claim-box"
              className="claim-input"
              value={claim}
              onChange={(e) => setClaim(e.target.value)}
              placeholder="Paste a theorem, physics statement, or paper claim..."
            />

            <div className="preset-row">
              {CLAIM_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="preset-btn"
                  onClick={() => {
                    setClaim(p.claim);
                    runVerification(p.claim);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="action-row">
              <button type="button" className="primary-btn" disabled={loading} onClick={() => runVerification()}>
                {loading ? <RefreshCw size={16} className="spin" /> : <Play size={16} />}
                <span>{loading ? 'Running Gemini verification…' : 'Verify & simulate'}</span>
              </button>

              {result && (
                <button type="button" className="secondary-btn" disabled={speaking} onClick={handleSpeak}>
                  <Volume2 size={15} />
                  <span>{speaking ? 'Speaking…' : 'Listen to verdict'}</span>
                </button>
              )}
            </div>
          </div>

          {error && <div className="error-box">{error}</div>}

          {result && (
            <>
              <div className={`verdict-banner ${result.overallVerdict}`}>
                <div className="verdict-header">
                  <span className={`verdict-tag ${result.overallVerdict}`}>{verdictLabel(result.overallVerdict)}</span>
                  <span className="verdict-meta">
                    {result.domain} · {result.confidence}% confidence · {(result.latencyMs / 1000).toFixed(1)}s
                    {result.cached ? ' (cached)' : ''}
                  </span>
                </div>
                <p className="verdict-summary">{result.summary}</p>
                {result.counterexampleSummary && (
                  <div className="counterexample-box">
                    <strong>Counterexample / boundary:</strong> {result.counterexampleSummary}
                  </div>
                )}
              </div>

              <div>
                <h2 className="section-title">Atomic subclaims</h2>
                <div className="subclaim-list">
                  {result.subclaims.map((sc) => (
                    <div key={sc.id} className="subclaim-item">
                      <div className="subclaim-top">
                        <p className="subclaim-stmt">{sc.statement}</p>
                        {sc.verdict === 'verified' ? (
                          <CheckCircle2 size={18} color="var(--pass)" style={{ flexShrink: 0 }} />
                        ) : sc.verdict === 'refuted' ? (
                          <XCircle size={18} color="var(--refute)" style={{ flexShrink: 0 }} />
                        ) : (
                          <AlertTriangle size={18} color="var(--conditional)" style={{ flexShrink: 0 }} />
                        )}
                      </div>
                      <p className="subclaim-ev">{sc.evidence}</p>
                      {sc.counterexample && (
                        <p className="subclaim-ev" style={{ color: 'var(--refute)' }}>
                          Counterexample: {sc.counterexample}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {result.codeExecution && (
                <div className="code-panel">
                  <div className="code-panel-head">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Terminal size={14} /> Gemini Code Execution (Python)
                    </span>
                    <span className="font-mono">{result.modelsUsed.join(', ')}</span>
                  </div>
                  <pre className="code-pre">{result.codeExecution.code}</pre>
                  <div className="code-output">{result.codeExecution.output}</div>
                </div>
              )}
            </>
          )}
        </section>

        <section className="bench-right">
          {result ? (
            <>
              <SimulationCanvas
                spec={result.simulation}
                params={params}
                onParamChange={(k, v) => setParams((prev) => ({ ...prev, [k]: v }))}
              />

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)' }}>
                  Drag any slider above to probe boundary regimes, then ask Gemini to evaluate your exact parameters.
                </span>
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={regimeLoading}
                  onClick={handleAnalyzeRegime}
                >
                  <Sliders size={14} />
                  <span>{regimeLoading ? 'Analyzing…' : 'Analyze current regime'}</span>
                </button>
              </div>

              {regimeInsight && (
                <div className="regime-box">
                  <div className="regime-title">{regimeInsight.regime}</div>
                  <div>{regimeInsight.insight}</div>
                </div>
              )}
            </>
          ) : (
            <div className="empty-stage">
              <h2>Test a scientific claim with live code and math</h2>
              <p>
                AxiomLab decomposes any scientific or mathematical statement into atomic subclaims, executes live Python
                verification in the Gemini API sandbox to hunt for counterexamples, and synthesizes an interactive
                simulation canvas you can manipulate directly.
              </p>
              <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)' }}>
                Pick one of the four presets on the left or enter your own hypothesis, then press{' '}
                <strong>Verify &amp; simulate</strong>.
              </p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
