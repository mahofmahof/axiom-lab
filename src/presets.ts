export interface ClaimPreset {
  label: string;
  domain: string;
  claim: string;
}

export const CLAIM_PRESETS: ClaimPreset[] = [
  {
    label: 'Logistic Chaos',
    domain: 'Dynamical Systems',
    claim:
      'In the logistic population model x_{n+1} = r * x_n * (1 - x_n), increasing the growth rate r always stabilizes the population at a single positive equilibrium for all r between 1 and 4.',
  },
  {
    label: 'Damped Resonance',
    domain: 'Classical Physics',
    claim:
      'A damped harmonic oscillator with damping coefficient d > 0 always oscillates around zero infinitely many times before decaying to rest.',
  },
  {
    label: 'Prime Density',
    domain: 'Number Theory',
    claim:
      'The prime counting function pi(x) is strictly less than x / ln(x) for all x > 17.',
  },
  {
    label: 'Gradient Descent',
    domain: 'Optimization',
    claim:
      'For a convex quadratic loss f(x) = 0.5 * L * x^2, gradient descent with any positive learning rate eta > 0 converges exponentially to the minimum x = 0.',
  },
];
