export function assertRateLimitsOption(options: object, subject: string): void {
  if ("rateLimit" in options) {
    throw new Error(
      `${subject} declares rateLimit: declare rateLimits as an array of rate limit declarations, one per independent limit`,
    );
  }
}
