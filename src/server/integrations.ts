import { config } from './config';
import { mailTransport } from './mail';

/**
 * Honest catalogue of provider adapters. "active" means it is running in this installation;
 * "available" means the adapter exists but is not configured; "not_built" means it is planned and
 * nothing in this codebase calls that service. Paid services are never activated implicitly.
 */
export type IntegrationStatus = 'active' | 'available' | 'not_built';

/** `liveWidgets`: how many of the viewing organization's employees are on a website right now. `connected`: its switched-on channels. */
export function integrationCatalogue(liveWidgets = 0, connected: string[] = []) {
  const channel = (id: 'whatsapp' | 'sms' | 'email', name: string, cost: string, note: string) => ({
    id: `channel-${id}`,
    category: 'Channel',
    name,
    status: (connected.includes(id) ? 'active' : 'available') as IntegrationStatus,
    cost,
    note: `${connected.includes(id) ? 'Connected for this organization.' : 'Not connected. An owner or admin connects it under Channels with the organization’s own account.'} ${note}`,
  });
  const ai = config.aiProvider;
  const embeddings = config.embeddingsProvider;
  const mail = mailTransport();
  return [
    { id: 'offline', category: 'AI model', name: 'Offline extractive mode', status: ai === 'offline' ? 'active' : 'available', cost: 'Free', note: 'Quotes matching approved knowledge. Deterministic; not a generative model.' },
    { id: 'ollama', category: 'AI model', name: 'Ollama (local model)', status: ai === 'ollama' ? 'active' : 'available', cost: 'Free software; you pay for the machine/GPU it runs on', note: ai === 'ollama' ? `Using model "${config.ollamaModel}".` : 'Set AI_PROVIDER=ollama and OLLAMA_MODEL to enable. Not live-tested in this build.' },
    { id: 'hash-embeddings', category: 'Embeddings', name: 'Offline lexical vectors', status: embeddings === 'offline' ? 'active' : 'available', cost: 'Free', note: 'Word-overlap vectors stored in pgvector. Not semantic.' },
    { id: 'ollama-embeddings', category: 'Embeddings', name: 'Ollama embeddings', status: embeddings === 'ollama' ? 'active' : 'available', cost: 'Free software; local compute', note: embeddings === 'ollama' ? `Using model "${config.ollamaEmbedModel}".` : 'Set EMBEDDINGS_PROVIDER=ollama and a 768-dimension OLLAMA_EMBED_MODEL, then re-index sources.' },
    { id: 'commercial-llm', category: 'AI model', name: 'OpenAI / Anthropic / Gemini', status: 'not_built', cost: 'Paid per token', note: 'The provider interface supports adding these; no adapter is included and none is called.' },
    { id: 'widget', category: 'Channel', name: 'Website chat widget', status: liveWidgets > 0 ? 'active' : 'available', cost: 'Free (self-hosted)', note: `${liveWidgets > 0 ? `On for ${liveWidgets} employee${liveWidgets === 1 ? '' : 's'}.` : 'Not switched on for any employee.'} Switched on per employee, under "Website chat". Answers use public knowledge only; only the sites you list can show it.` },
    channel('whatsapp', 'WhatsApp (Meta Cloud API)', 'Meta charges per conversation; you need your own Meta business account', 'Customers write to your number and an AI employee answers from public knowledge. Tested against a stand-in server only, not against Meta.'),
    channel('sms', 'SMS (Twilio)', 'Twilio charges per message, on your own account', 'Outgoing text messages from your team to a lead. Tested against a stand-in server only, not against Twilio.'),
    channel('email', 'Email to customers (your SMTP server)', 'Free software; your mail provider may charge', 'Your team emails leads, and approved follow-up drafts are sent, through your own mail server.'),
    { id: 'voice', category: 'Channel', name: 'Phone / voice', status: 'not_built', cost: 'Paid per minute (telephony + speech)', note: 'Not built. Nothing in this product makes or answers calls.' },
    {
      id: 'email',
      category: 'Email',
      name: 'Account email over SMTP',
      status: mail === 'smtp' ? 'active' : 'available',
      cost: 'Free software; your mail server or provider may charge',
      note:
        mail === 'smtp'
          ? 'Sends password reset links, email confirmations and invitations. Messages to customers use the organization’s own connection under Channels.'
          : mail === 'log'
            ? 'Not configured. Development mode: reset links are printed in the server log, nothing is sent. Set SMTP_URL and MAIL_FROM to send.'
            : 'Not configured: no account email is sent. Set SMTP_URL and MAIL_FROM to send password reset links, confirmations and invitations.',
    },
    { id: 'calendar-feed', category: 'Calendar', name: 'Calendar link (ICS)', status: 'available', cost: 'Free', note: 'A private read-only link that Google Calendar, Outlook and Apple Calendar can subscribe to. Created under “Opening hours and calendar”.' },
    { id: 'calendar', category: 'Calendar', name: 'Google / Outlook two-way sync', status: 'not_built', cost: 'Free with an existing account', note: 'Not built. Events in your own calendar do not block times here.' },
    { id: 'payments', category: 'Billing', name: 'Online payment processor', status: 'not_built', cost: 'Paid per transaction', note: 'Not built: no card or wallet payment is taken inside the product. Invoices are written by the platform administrator and marked paid by hand.' },
  ] satisfies Array<{ id: string; category: string; name: string; status: IntegrationStatus; cost: string; note: string }>;
}
