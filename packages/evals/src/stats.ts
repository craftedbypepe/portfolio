// Sampling and agreement (Stage A addendum rules 6–8). Report denominators and confusion matrices; κ is shown
// with its n and is never used as a gate below 30 cases per task.

/** Deterministic PRNG (mulberry32), so samples and packet order are reproducible from a seed. */
export const seededRandom = (seed: number) => () => {
  let t = (seed = (seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export function shuffle<T>(items: readonly T[], seed: number): T[] {
  const rnd = seededRandom(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export const MIN_NEGATIVE_SHARE = 0.3;

/**
 * Draws `size` cases with at least 30% negatives (rule 7). Throws if the pool cannot satisfy the quota, so a
 * thin negative set is visible instead of silently diluted.
 */
export function stratifiedSample<T extends { stratum: 'positive' | 'negative' }>(
  pool: readonly T[],
  size: number,
  seed: number,
): T[] {
  const negatives = shuffle(
    pool.filter((c) => c.stratum === 'negative'),
    seed,
  );
  const positives = shuffle(
    pool.filter((c) => c.stratum === 'positive'),
    seed + 1,
  );
  const needNeg = Math.ceil(size * MIN_NEGATIVE_SHARE);
  if (negatives.length < needNeg)
    throw new Error(
      `Need ${needNeg} negative cases for a sample of ${size}; pool has ${negatives.length}`,
    );
  const take = negatives.slice(0, needNeg);
  const rest = shuffle([...negatives.slice(needNeg), ...positives], seed + 2).slice(
    0,
    size - needNeg,
  );
  if (take.length + rest.length < size)
    throw new Error(`Pool has ${pool.length} cases; sample of ${size} requested`);
  return shuffle([...take, ...rest], seed + 3);
}

export const negativeShare = (cases: readonly { stratum: string }[]) =>
  cases.length ? cases.filter((c) => c.stratum === 'negative').length / cases.length : 0;

export interface Agreement<L extends string> {
  n: number;
  labels: L[];
  /** matrix[a][b] = count where rater A said a and rater B said b. */
  matrix: Record<L, Record<L, number>>;
  observed: number;
  kappa: number | null;
  /** Rule 8: κ is reported, but only usable as a gate at n ≥ 30. */
  gateEligible: boolean;
  note: string;
}

export const KAPPA_GATE_MIN_N = 30;

/** Cohen's κ for two raters over the same items, with its confusion matrix and denominator. */
export function agreement<L extends string>(
  labels: readonly L[],
  a: readonly L[],
  b: readonly L[],
): Agreement<L> {
  if (a.length !== b.length) throw new Error('Raters must label the same items');
  const n = a.length;
  const matrix = Object.fromEntries(
    labels.map((x) => [x, Object.fromEntries(labels.map((y) => [y, 0]))]),
  ) as Record<L, Record<L, number>>;
  a.forEach((x, i) => {
    const y = b[i] as L;
    if (!(x in matrix) || !(y in matrix)) throw new Error(`Unknown label ${x}/${y}`);
    matrix[x][y]++;
  });
  const agree = labels.reduce((s, l) => s + matrix[l][l], 0);
  const observed = n ? agree / n : 0;
  const expected = n
    ? labels.reduce(
        (s, l) =>
          s +
          (labels.reduce((r, m) => r + matrix[l][m], 0) / n) *
            (labels.reduce((r, m) => r + matrix[m][l], 0) / n),
        0,
      )
    : 0;
  const kappa = n === 0 || expected === 1 ? null : (observed - expected) / (1 - expected);
  const gateEligible = n >= KAPPA_GATE_MIN_N;
  return {
    n,
    labels: [...labels],
    matrix,
    observed,
    kappa,
    gateEligible,
    note: gateEligible ? `n=${n}` : `n=${n} < ${KAPPA_GATE_MIN_N}: descriptive only, not a gate`,
  };
}
