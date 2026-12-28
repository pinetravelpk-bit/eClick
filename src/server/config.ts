/** Runtime configuration, read lazily so tests and scripts can set process.env first. */
export const config = {
  get databaseUrl() {
    return process.env.DATABASE_URL ?? 'postgres://workforce:workforce@127.0.0.1:5432/workforce_dev';
  },
  get appUrl() {
    return (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  },
  get queueMode(): 'inline' | 'bullmq' {
    return process.env.QUEUE_MODE === 'bullmq' ? 'bullmq' : 'inline';
  },
  get redisUrl() {
    return process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
  },
  get aiProvider(): 'offline' | 'ollama' {
    return process.env.AI_PROVIDER === 'ollama' && process.env.OLLAMA_MODEL ? 'ollama' : 'offline';
  },
  get ollamaUrl() {
    return process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
  },
  get ollamaModel() {
    return process.env.OLLAMA_MODEL ?? '';
  },
  get embeddingsProvider(): 'offline' | 'ollama' {
    return process.env.EMBEDDINGS_PROVIDER === 'ollama' && process.env.OLLAMA_EMBED_MODEL ? 'ollama' : 'offline';
  },
  get ollamaEmbedModel() {
    return process.env.OLLAMA_EMBED_MODEL ?? '';
  },
  /** How long one model call may take. Models on a CPU can need well over a minute for a long answer. */
  get ollamaTimeoutMs() {
    const value = Number(process.env.OLLAMA_TIMEOUT_MS);
    return Number.isFinite(value) && value >= 5_000 ? value : 120_000;
  },
  /** Overrides the built-in minimum similarity for the configured embedding model (0–1). Empty: built-in value. */
  get embeddingsMinScore(): number | null {
    const value = Number(process.env.EMBEDDINGS_MIN_SCORE);
    return process.env.EMBEDDINGS_MIN_SCORE && Number.isFinite(value) && value > 0 && value < 1 ? value : null;
  },
  get cookieSecure() {
    return process.env.COOKIE_SECURE === 'true';
  },
  get rateLimitDisabled() {
    return process.env.RATE_LIMIT_DISABLED === 'true';
  },
  get isProduction() {
    return process.env.NODE_ENV === 'production';
  },
  /** SMTP connection URL, e.g. smtp://user:password@mail.example.com:587. Empty: no email is sent. */
  get smtpUrl() {
    return process.env.SMTP_URL ?? '';
  },
  get mailFrom() {
    return process.env.MAIL_FROM ?? '';
  },
  /**
   * How plans are changed. "simulation": an organization switches plan itself and nothing is charged.
   * "invoice": the platform operator sets the plan after payment; organizations can only ask for one.
   */
  get billingMode(): 'simulation' | 'invoice' {
    return process.env.BILLING_MODE === 'invoice' ? 'invoice' : 'simulation';
  },
  /** How to pay an invoice (bank account, wallet number, reference to quote). Shown on invoices. */
  get billingInstructions() {
    return (process.env.BILLING_INSTRUCTIONS ?? '').replace(/\\n/g, '\n').slice(0, 2000);
  },
  /** Who issues invoices: a name and address block for the invoice header. */
  get billingIssuer() {
    return (process.env.BILLING_ISSUER ?? '').replace(/\\n/g, '\n').slice(0, 500);
  },
  /** Key for encrypting stored secrets (authenticator secrets, an organization's channel credentials). */
  get appSecret() {
    const value = process.env.APP_SECRET ?? '';
    return value.length >= 16 ? value : '';
  },
  /** Where WhatsApp Cloud API calls go. Changed only to follow a newer API version, or by tests. */
  get whatsappApiBase() {
    return (process.env.WHATSAPP_API_BASE ?? 'https://graph.facebook.com/v21.0').replace(/\/$/, '');
  },
  get twilioApiBase() {
    return (process.env.TWILIO_API_BASE ?? 'https://api.twilio.com').replace(/\/$/, '');
  },
  /** Bearer token for GET /api/v1/metrics. Shorter than 16 characters, or empty: the endpoint answers 404. */
  get metricsToken() {
    const value = process.env.METRICS_TOKEN ?? '';
    return value.length >= 16 ? value : '';
  },
  /** Largest file accepted for knowledge import, in megabytes. */
  get maxUploadMb() {
    const value = Number(process.env.MAX_UPLOAD_MB);
    return Number.isFinite(value) && value >= 1 && value <= 50 ? value : 10;
  },
  /** Test and development only: lets the page importer read addresses on this machine. Never set in production. */
  get allowPrivateFetch() {
    return process.env.ALLOW_PRIVATE_FETCH === 'true' && process.env.NODE_ENV !== 'production';
  },
};
