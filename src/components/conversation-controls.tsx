'use client';

import { T, useT } from './i18n';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api-client';
import { useAction } from '@/lib/use-action';
import { Button, Notice, Textarea } from './ui';

export function ConversationControls({ conversationId, status, canWrite }: { conversationId: string; status: string; canWrite: boolean }) {
  const router = useRouter();
  const t = useT();
  const { run, error, isPending, pending } = useAction();
  const [reply, setReply] = useState('');
  const [delivery, setDelivery] = useState<string | null>(null);

  async function handover(action: 'take_over' | 'return_to_ai' | 'close') {
    if (action === 'close' && !window.confirm(t('Close this conversation? It cannot be reopened.'))) return;
    const done = await run(action, () => api('POST', `/conversations/${conversationId}/handover`, { action }).then(() => true));
    if (done) router.refresh();
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    setDelivery(null);
    const sent = await run('reply', () => api<{ delivery?: { status: string; error: string } }>('POST', `/conversations/${conversationId}/messages`, { content: reply }));
    if (sent) {
      setReply('');
      // On WhatsApp the reply is kept in the transcript either way; say so if it did not go out.
      if (sent.delivery && sent.delivery.status !== 'sent') setDelivery(sent.delivery.error || t('The provider did not accept the message.'));
      router.refresh();
    }
  }

  if (!canWrite) return null;
  return (
    <div className="border-t border-line-soft p-4">
      {error && <Notice tone="danger" title={error} className="mb-3" />}
      {delivery && (
        <Notice tone="danger" title="Your reply was saved here but was NOT delivered on WhatsApp" className="mb-3">
          {delivery}
        </Notice>
      )}
      {status === 'human' && (
        <form onSubmit={send} className="mb-3 flex items-end gap-2">
          <label className="flex-1">
            <span className="sr-only"><T>Reply as a team member</T></span>
            <Textarea rows={2} value={reply} onChange={(event) => setReply(event.target.value)} maxLength={4000} placeholder="Reply as a team member…" />
          </label>
          <Button type="submit" busy={isPending('reply')} disabled={!reply.trim()}>
            <T>Send reply</T>
          </Button>
        </form>
      )}
      <div className="flex flex-wrap gap-2">
        {status === 'open' && (
          <Button variant="secondary" busy={isPending('take_over')} disabled={pending !== null} onClick={() => handover('take_over')}>
            <T>Take over from the AI</T>
          </Button>
        )}
        {status === 'human' && (
          <Button variant="secondary" busy={isPending('return_to_ai')} disabled={pending !== null} onClick={() => handover('return_to_ai')}>
            <T>Return to the AI employee</T>
          </Button>
        )}
        {status !== 'closed' && (
          <Button variant="ghost" busy={isPending('close')} disabled={pending !== null} onClick={() => handover('close')}>
            <T>Close conversation</T>
          </Button>
        )}
        {status === 'closed' && <p className="text-sm text-muted"><T>This conversation is closed.</T></p>}
      </div>
    </div>
  );
}
