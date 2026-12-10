const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export function createGeminiRequestBudget(
  maxRequestsPerMinute: number,
  maxRequestsPerDay: number,
  now: () => number = Date.now
): (model: string) => void {
  if (!Number.isSafeInteger(maxRequestsPerMinute) || maxRequestsPerMinute < 1) {
    throw new Error('Gemini per-minute request budget must be a positive integer.');
  }
  if (!Number.isSafeInteger(maxRequestsPerDay) || maxRequestsPerDay < 1) {
    throw new Error('Gemini daily request budget must be a positive integer.');
  }

  const requestsByModel = new Map<string, number[]>();

  return (model: string) => {
    const currentTime = now();
    const cutoff = currentTime - DAY_MS;
    const requests = (requestsByModel.get(model) ?? []).filter(
      (timestamp) => timestamp > cutoff
    );
    const requestsThisMinute = requests.filter(
      (timestamp) => timestamp > currentTime - MINUTE_MS
    ).length;

    if (requests.length >= maxRequestsPerDay) {
      throw new Error(
        `Gemini local daily quota budget reached for model ${model}.`
      );
    }
    if (requestsThisMinute >= maxRequestsPerMinute) {
      throw new Error(
        `Gemini local per-minute quota budget reached for model ${model}.`
      );
    }

    requests.push(currentTime);
    requestsByModel.set(model, requests);
  };
}

function readPositiveInteger(name: string, defaultValue: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return defaultValue;

  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

let activeBudgetConfig = '';
let activeBudget: ((model: string) => void) | undefined;

export function reserveGeminiRequest(model: string): void {
  const maxPerMinute = readPositiveInteger('GEMINI_MAX_REQUESTS_PER_MIN', 10);
  const maxPerDay = readPositiveInteger('GEMINI_MAX_REQUESTS_PER_DAY', 400);
  const config = `${maxPerMinute}:${maxPerDay}`;

  if (!activeBudget || activeBudgetConfig !== config) {
    activeBudget = createGeminiRequestBudget(maxPerMinute, maxPerDay);
    activeBudgetConfig = config;
  }
  activeBudget(model);
}
