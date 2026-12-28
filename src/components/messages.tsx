import { T } from './i18n';
import type { ActionOutcome, Citation } from '@/server/conversations';
import { Badge, cx, type Tone } from './ui';

export type ChatMessage = {
  id: string;
  role: string;
  content: string;
  citations?: Citation[];
  actions?: ActionOutcome[];
  mode?: string | null;
  authorName?: string | null;
  streaming?: boolean;
};

const OUTCOME: Record<ActionOutcome['outcome'], { tone: Tone; label: string }> = {
  executed: { tone: 'ok', label: 'Done' },
  awaiting_approval: { tone: 'warn', label: 'Needs approval' },
  simulated: { tone: 'neutral', label: 'Sandbox only' },
  failed: { tone: 'danger', label: 'Failed' },
};

export function MessageBubble({ message, agentName }: { message: ChatMessage; agentName: string }) {
  const isUser = message.role === 'user';
  const isOperator = message.role === 'operator';
  const operator = message.authorName != null ? <T vars={{ name: message.authorName }}>{'{name} (team)'}</T> : <T>Team member (team)</T>;
  const who = isUser ? <T>Customer</T> : isOperator ? operator : agentName;
  const citations = dedupe(message.citations ?? []);
  return (
    <div data-message={message.role} className={cx('flex flex-col', isUser ? 'items-end' : 'items-start')}>
      <span className="mb-1 px-1 text-xs text-muted">{who}</span>
      <div
        className={cx(
          'max-w-[92%] rounded-2xl px-4 py-2.5 text-[15px] sm:max-w-[80%]',
          isUser ? 'rounded-ee-md bg-ink text-white' : isOperator ? 'rounded-es-md border border-warn/30 bg-warn-soft text-ink' : 'rounded-es-md border border-line bg-surface text-ink',
        )}
      >
        <p dir="auto" className={cx('prose-answer', message.streaming && 'caret')}>{message.content || (message.streaming ? '' : '…')}</p>
        {(citations.length > 0 || (message.actions?.length ?? 0) > 0) && (
          <div className="mt-2.5 space-y-2 border-t border-line-soft pt-2.5">
            {citations.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted"><T>Sources:</T></span>
                {citations.map((citation) => (
                  <Badge key={citation.sourceId} tone="brand">
                    {citation.title}
                  </Badge>
                ))}
              </div>
            )}
            {message.actions?.map((action, index) => (
              <div key={index} className="flex flex-wrap items-start gap-2 text-sm">
                <Badge tone={OUTCOME[action.outcome].tone}>{OUTCOME[action.outcome].label}</Badge>
                <span dir="auto" className="keep-side min-w-0 flex-1 text-ink-soft"><T>{action.summary}</T></span>
              </div>
            ))}
          </div>
        )}
      </div>
      {message.role === 'assistant' && message.mode === 'offline' && !message.streaming && (
        <span className="mt-1 px-1 text-[11px] text-faint"><T>Offline mode — quoted from approved knowledge, not generated</T></span>
      )}
      {message.role === 'assistant' && message.mode === 'unavailable' && <span className="mt-1 px-1 text-[11px] text-danger"><T>The AI model could not be reached</T></span>}
      {message.role === 'assistant' && message.mode === 'guard' && !message.streaming && (
        <span className="mt-1 px-1 text-[11px] text-muted"><T>{"Standard reply — a safety rule set the model's own answer aside"}</T></span>
      )}
      {message.role === 'assistant' && message.mode === 'no_match' && !message.streaming && (
        <span className="mt-1 px-1 text-[11px] text-muted"><T>Standard reply — no approved knowledge matched, so the model was not asked</T></span>
      )}
    </div>
  );
}

function dedupe(citations: Citation[]) {
  const seen = new Set<string>();
  return citations.filter((citation) => (seen.has(citation.sourceId) ? false : (seen.add(citation.sourceId), true)));
}
