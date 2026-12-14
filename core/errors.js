/** A Steam endpoint answered with a non-2xx status. */
export class ApiError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
  /** True when the access token was rejected (expired or invalid). */
  get isAuthError() { return this.status === 401 || this.status === 403; }
}

/** Steam's store is throttling lookups (roughly 200 per 5 minutes). */
export class RateLimitedError extends Error {
  constructor(message = 'Steam is limiting store lookups. Wait a few minutes and try again.') {
    super(message);
    this.name = 'RateLimitedError';
  }
}

/** The signed-in account is not part of any Steam Family. */
export class NotInFamilyError extends Error {
  constructor(message = 'This Steam account is not in a Steam Family.') {
    super(message);
    this.name = 'NotInFamilyError';
  }
}
