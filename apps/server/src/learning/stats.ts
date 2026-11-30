/** Small, dependency-free statistics used by the learning engine. Methods are documented in LEARNING-METHODOLOGY.md. */

export const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Standard normal CDF (Abramowitz–Stegun 7.1.26). */
export function normCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/**
 * Mann–Whitney U test (two-sided, normal approximation with tie correction). Rank-based, so a single viral
 * outlier cannot dominate the result the way it would in a t-test on raw views.
 */
export function mannWhitney(a: number[], b: number[]): { u: number; z: number; p: number } {
  const all = [...a.map((v) => ({ v, g: 0 })), ...b.map((v) => ({ v, g: 1 }))].sort((x, y) => x.v - y.v);
  const ranks = new Array(all.length).fill(0);
  let tieTerm = 0;
  for (let i = 0; i < all.length;) {
    let j = i;
    while (j + 1 < all.length && all[j + 1]!.v === all[i]!.v) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[k] = r;
    const t = j - i + 1; tieTerm += t ** 3 - t;
    i = j + 1;
  }
  const n1 = a.length, n2 = b.length, n = n1 + n2;
  const r1 = all.reduce((s, x, i) => s + (x.g === 0 ? ranks[i] : 0), 0);
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const mu = (n1 * n2) / 2;
  const sigma = Math.sqrt(((n1 * n2) / 12) * ((n + 1) - tieTerm / (n * (n - 1) || 1)));
  if (sigma === 0) return { u: u1, z: 0, p: 1 };
  const z = (u1 - mu - Math.sign(u1 - mu) * 0.5) / sigma; // continuity correction
  return { u: u1, z, p: 2 * (1 - normCdf(Math.abs(z))) };
}

/** Hodges–Lehmann estimate of the shift (treatment − control): median of pairwise differences. */
export function hodgesLehmann(treatment: number[], control: number[]): number {
  const d: number[] = [];
  for (const t of treatment) for (const c of control) d.push(t - c);
  return median(d);
}

/** Flag values more than `k`× the group median as outliers (likely viral distribution events). */
export function outliers(xs: number[], k = 5): number[] {
  const m = median(xs);
  return m > 0 ? xs.filter((x) => x > k * m) : [];
}

export interface EvidenceVerdict {
  verdict: "insufficient_evidence" | "supported" | "not_supported" | "inconclusive";
  reasons: string[];
  stats?: { n_control: number; n_treatment: number; median_control: number; median_treatment: number; shift: number; p: number; alpha_used: number; outliers: number[] };
}

/**
 * Evaluate an experiment's primary metric. Guards: minimum n per arm, all videos at the comparison age,
 * and an alpha that shrinks with every look (Bonferroni over looks) so repeated checking cannot manufacture a win.
 */
export function evaluate(control: number[], treatment: number[], opts: { minPerArm: number; look: number; alpha?: number; higherIsBetter?: boolean }): EvidenceVerdict {
  const reasons: string[] = [];
  if (control.length < opts.minPerArm || treatment.length < opts.minPerArm) {
    reasons.push(`Need ≥${opts.minPerArm} videos per arm at the comparison age (have control ${control.length}, treatment ${treatment.length}).`);
    return { verdict: "insufficient_evidence", reasons };
  }
  const alpha = (opts.alpha ?? 0.05) / Math.max(1, opts.look);
  const lc = control.map((x) => Math.log1p(Math.max(0, x))), lt = treatment.map((x) => Math.log1p(Math.max(0, x)));
  const mw = mannWhitney(lt, lc);
  const shift = hodgesLehmann(treatment, control);
  const out = outliers([...control, ...treatment]);
  const stats = { n_control: control.length, n_treatment: treatment.length, median_control: median(control), median_treatment: median(treatment), shift, p: mw.p, alpha_used: alpha, outliers: out };
  if (out.length) reasons.push(`${out.length} outlier value(s) >5× median present; rank test limits their influence — inspect them.`);
  if (mw.p < alpha) {
    const better = (opts.higherIsBetter ?? true) ? shift > 0 : shift < 0;
    reasons.push(`Rank test p=${mw.p.toFixed(4)} < α=${alpha.toFixed(4)} (look ${opts.look}).`);
    return { verdict: better ? "supported" : "not_supported", reasons, stats };
  }
  reasons.push(`No significant difference: p=${mw.p.toFixed(4)} ≥ α=${alpha.toFixed(4)} (look ${opts.look}).`);
  return { verdict: "inconclusive", reasons, stats };
}
