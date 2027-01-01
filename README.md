# AxiomLab

**Interactive Scientific Claim Verification & Simulation Bench** — built for **Build the future with the Gemini API: New Year Virtual Hackathon** (Google DeepMind × Cerebral Valley).

AxiomLab turns any scientific or mathematical claim into:
1. **Atomic Subclaim Decomposition** (`gemini-3.5-flash-lite` structured output) — breaks complex hypotheses into testable units with `verified`, `refuted`, or `conditional` verdicts.
2. **Live Computational Verification** (`gemini-3.8-flash` with Gemini **Code Execution**) — executes Python verification scripts in the Gemini sandbox to hunt for concrete numeric counterexamples and boundary regimes.
3. **Interactive 60 FPS Simulation Canvas** — renders the mathematical model with live parameter sliders so researchers can probe where a claim holds or breaks, then run real-time regime analysis (`/api/mutate`).
4. **Spoken Research Briefing** (`gemini-3.8-flash-tts`) — synthesizes a concise audio summary of the verdict and counterexample.

## Architecture & Security

- **100% Server-Side Gemini API Integration:** All calls use the official `@google/genai` SDK inside `server/gemini.ts`. No API key is ever bundled or exposed to the browser.
- **Quota Protection:** Built-in per-IP sliding window rate limiting, exponential backoff with jitter on HTTP 429/503, and in-memory LRU caching.

## Run Locally

```bash
npm install
export GEMINI_API_KEY="your_ai_studio_key"
npm run build
npm start
# Open http://localhost:8787
```

## License

MIT
