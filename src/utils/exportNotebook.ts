import type { VerificationResult } from '../../server/types';

export function downloadJupyterNotebook(result: VerificationResult): void {
  const mdLines = [
    `# AxiomLab Verification Report\n`,
    `\n`,
    `**Domain:** ${result.domain}  \n`,
    `**Verdict:** \`${result.overallVerdict.toUpperCase()}\` (${result.confidence}% confidence)  \n`,
    `**Models:** ${result.modelsUsed.join(', ')}\n`,
    `\n`,
    `## Claim\n`,
    `> ${result.claim}\n`,
    `\n`,
    `## Summary\n`,
    `${result.summary}\n`,
  ];

  if (result.counterexampleSummary) {
    mdLines.push(`\n## Counterexample / Boundary\n`, `${result.counterexampleSummary}\n`);
  }

  mdLines.push(`\n## Atomic Subclaims\n`);
  for (const sc of result.subclaims) {
    mdLines.push(`- **[${sc.verdict.toUpperCase()}]** ${sc.statement} — ${sc.evidence}\n`);
  }

  if (result.citations?.length) {
    mdLines.push(`\n## Grounded Literature Sources\n`);
    for (const c of result.citations) {
      mdLines.push(`- [${c.title}](${c.uri})\n`);
    }
  }

  const cells: Array<Record<string, unknown>> = [
    {
      cell_type: 'markdown',
      metadata: {},
      source: mdLines,
    },
  ];

  if (result.codeExecution?.code) {
    cells.push({
      cell_type: 'code',
      execution_count: 1,
      metadata: {},
      outputs: [
        {
          name: 'stdout',
          output_type: 'stream',
          text: (result.codeExecution.output || '').split('\n').map((l) => l + '\n'),
        },
      ],
      source: result.codeExecution.code.split('\n').map((l) => l + '\n'),
    });
  }

  const notebook = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' },
      language_info: { name: 'python', version: '3.11' },
    },
    cells,
  };

  const blob = new Blob([JSON.stringify(notebook, null, 2)], { type: 'application/x-ipynb+json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = result.domain.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  a.href = url;
  a.download = `axiomlab_${slug}_verification.ipynb`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
