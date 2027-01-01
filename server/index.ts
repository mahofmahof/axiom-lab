import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import { verifyScientificClaim, analyzeRegimeShift, synthesizeVerdictAudio, repairScientificClaim } from './gemini.js';
import type { VerificationResult } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load local .env and parent workspace .env if present (never expose keys to client)
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const app = express();
const PORT = Number(process.env.PORT || 8787);

app.use(cors());
app.use(express.json({ limit: '8mb' }));

// Simple in-memory LRU cache (max 40 claims) to protect free-tier quota
const cache = new Map<string, VerificationResult>();
const MAX_CACHE = 40;

// Simple per-IP sliding window rate limiter (20 req / min)
const rateMap = new Map<string, number[]>();
function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const recent = (rateMap.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= 20) return false;
  recent.push(now);
  rateMap.set(ip, recent);
  return true;
}

app.get('/api/health', (_req, res) => {
  const configured = Boolean(process.env.GEMINI_API_KEY || process.env.MAHOF_GEMINI_API);
  res.json({
    ok: true,
    service: 'AxiomLab',
    geminiConfigured: configured,
    models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.8-flash-tts'],
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/verify', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'Rate limit exceeded. Please wait a few seconds and try again.' });
    return;
  }

  const claim = String(req.body?.claim ?? '').trim();
  const attachment = req.body?.attachment;
  const bypassCache = Boolean(req.body?.bypassCache);
  if (!attachment && (claim.length < 8 || claim.length > 2000)) {
    res.status(400).json({ error: 'Please enter a scientific claim (8–2,000 chars) or attach an image/PDF.' });
    return;
  }

  const cacheKey = claim.toLowerCase();
  if (!attachment && !bypassCache && cache.has(cacheKey)) {
    const hit = cache.get(cacheKey)!;
    res.json({ ...hit, cached: true });
    return;
  }

  try {
    const result = await verifyScientificClaim(claim, attachment);
    if (!attachment) {
      if (cache.size >= MAX_CACHE) {
        const oldest = cache.keys().next().value;
        if (oldest) cache.delete(oldest);
      }
      cache.set(cacheKey, result);
    }
    res.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Verification failed';
    res.status(502).json({ error: message });
  }
});

app.post('/api/mutate', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'Rate limit exceeded.' });
    return;
  }
  const claim = String(req.body?.claim ?? '').trim();
  const parameters = req.body?.parameters;
  if (!claim || !parameters || typeof parameters !== 'object') {
    res.status(400).json({ error: 'Missing claim or parameters.' });
    return;
  }
  try {
    const analysis = await analyzeRegimeShift(claim, parameters as Record<string, number>);
    res.json(analysis);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Regime analysis failed';
    res.status(502).json({ error: message });
  }
});

app.post('/api/repair', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'Rate limit exceeded.' });
    return;
  }
  const claim = String(req.body?.claim ?? '').trim();
  const counterexample = String(req.body?.counterexample ?? '').trim();
  const summary = String(req.body?.summary ?? '').trim();
  if (!claim) {
    res.status(400).json({ error: 'Missing claim.' });
    return;
  }
  try {
    const repaired = await repairScientificClaim(claim, counterexample, summary);
    res.json(repaired);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Claim repair failed';
    res.status(502).json({ error: message });
  }
});

app.post('/api/speak', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'Rate limit exceeded.' });
    return;
  }
  const text = String(req.body?.text ?? '').trim();
  if (!text) {
    res.status(400).json({ error: 'Missing text to synthesize.' });
    return;
  }
  try {
    const audio = await synthesizeVerdictAudio(text);
    res.json(audio);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Audio synthesis failed';
    res.status(502).json({ error: message });
  }
});

// Serve built frontend in production
const distDir = path.resolve(__dirname, '../dist');
app.use(express.static(distDir));
app.get('*', (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`[AxiomLab] Server listening on http://localhost:${PORT}`);
});
