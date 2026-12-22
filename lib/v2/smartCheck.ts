export type StockOperation = 'add' | 'subtract' | 'set';

export interface StockChangeSafetyInput {
  sku: string;
  name: string;
  currentQty: number;
  delta: number;
  operation: StockOperation;
  newQty: number;
}

export interface StockChangeSafetyResult {
  requiresConfirm: boolean;
  reasons: string[];
  before: number;
  after: number;
  delta: number;
}

export interface BackgroundAnomalyInput {
  sku: string;
  name: string;
  before: number;
  after: number;
  delta: number;
  actionLabel: string;
}

export interface BackgroundAnomalyResult {
  id: string;
  severity: 'info' | 'warn';
  title: string;
  message: string;
  summary: string;
}

export type CountVarianceLevel = 'match' | 'minor' | 'major';

export interface CountVarianceResult {
  diff: number;
  pct: number | null;
  level: CountVarianceLevel;
  needsReason: boolean;
}

/**
 * Tier 1 — Instant Safety Check (< 50ms)
 * Blocks for quick confirmation ONLY when an action poses real danger:
 * negative stock, or an extreme quantity change (possible extra-zero typo).
 */
export function evaluateStockChangeSafety(
  input: StockChangeSafetyInput
): StockChangeSafetyResult {
  const { currentQty, delta, newQty } = input;
  const reasons: string[] = [];

  if (newQty < 0) {
    reasons.push(
      `This change would make stock negative (${newQty} units). Please double-check the quantity.`
    );
  }

  const absDelta = Math.abs(delta);
  if (absDelta >= 1000) {
    reasons.push(
      `This is a very large change (${delta > 0 ? '+' : ''}${delta} units). Please make sure there is no extra zero.`
    );
  } else if (currentQty > 0 && absDelta >= currentQty * 5 && absDelta >= 50) {
    reasons.push(
      `This change (${absDelta} units) is 5× or more than the current stock (${currentQty} units).`
    );
  }

  return {
    requiresConfirm: reasons.length > 0,
    reasons,
    before: currentQty,
    after: newQty,
    delta,
  };
}

/**
 * Tier 2 — Background Anomaly Check (non-blocking)
 * Runs right after a save succeeds and surfaces a gentle review popup
 * if the change looks unusually big compared to previous stock.
 */
export function evaluateBackgroundAnomaly(
  input: BackgroundAnomalyInput
): BackgroundAnomalyResult | null {
  const { sku, name, before, after, delta, actionLabel } = input;
  const absDelta = Math.abs(delta);
  const deltaSign = delta > 0 ? '+' : '';
  const summary = `${sku} (${name}): ${before} → ${after} (${deltaSign}${delta})`;

  if (absDelta >= 100) {
    return {
      id: `${sku}-${Date.now()}`,
      severity: 'warn',
      title: 'Large stock change saved',
      message: `${actionLabel} changed stock by ${deltaSign}${delta} units. Take a quick look to make sure this matches your paperwork.`,
      summary,
    };
  }

  if (before > 0 && absDelta / before >= 0.5 && absDelta >= 20) {
    const pct = Math.round((absDelta / before) * 100);
    return {
      id: `${sku}-${Date.now()}`,
      severity: 'info',
      title: 'Big percentage change saved',
      message: `${actionLabel} moved stock by about ${pct}% (${deltaSign}${delta} units). You can review it anytime if needed.`,
      summary,
    };
  }

  return null;
}

/**
 * Stock Count Variance Guard
 * Evaluates difference between system stock and physical counted stock.
 */
export function evaluateCountVariance(
  systemQty: number,
  countedQty: number
): CountVarianceResult {
  const diff = countedQty - systemQty;
  const absDiff = Math.abs(diff);
  const pct = systemQty > 0 ? Number(((diff / systemQty) * 100).toFixed(1)) : null;

  if (diff === 0) {
    return { diff, pct, level: 'match', needsReason: false };
  }

  if (absDiff <= 5 && (pct === null || Math.abs(pct) <= 10)) {
    return { diff, pct, level: 'minor', needsReason: false };
  }

  return { diff, pct, level: 'major', needsReason: true };
}
