export function useRulesDemoMode(): boolean {
  return (
    !process.env.ANTHROPIC_API_KEY &&
    process.env.DEMO_MODE === 'true' &&
    process.env.NODE_ENV !== 'production'
  );
}

export function requireAnalysisConfiguration(): boolean {
  if (process.env.ANTHROPIC_API_KEY) return false;
  if (useRulesDemoMode()) return true;

  throw Object.assign(
    new Error('AI analysis is not configured. Set ANTHROPIC_API_KEY or enable DEMO_MODE=true in development.'),
    { statusCode: 503 }
  );
}

