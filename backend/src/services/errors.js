export class AppError extends Error {
  constructor(status, code, message, options = {}) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.providerDiagnostic = options.providerDiagnostic;
  }
}
