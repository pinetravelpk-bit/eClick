import { T } from '@/components/i18n';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AutoRefresh } from '@/components/auto-refresh';
import { ConversationControls } from '@/components/conversation-controls';
import { MessageBubble } from '@/components/messages';
import { Badge, Card, Notice, StatusBadge } from '@/components/ui';
import { requireSession } from '@/lib/page-session';
import { formatDateTime } from '@/lib/format';
import { getLocale, getT } from '@/lib/i18n-server';
import { can } from '@/server/auth/rbac';
import { getConversation, listMessages } from '@/server/conversations';

export const metadata = { title: 'Conversation' };

export default async function ConversationPage({ params }: { params: Promise<{ conversationId: string }> }) {
  const session = await requireSession('conversations:read');
  const { conversationId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) notFound();
  const conversation = await getConversation(session.orgId, conversationId).catch(() => null);
  if (!conversation) notFound();
  const messages = await listMessages(session.orgId, conversationId);
  const t = await getT();
  const locale = await getLocale();
  // The employee's name is a link inside the sentence: translate the sentence whole, then put the link where {agent} stands.
  const [beforeAgent, afterAgent = ''] = t('With {agent} · started {date}', { date: formatDateTime(conversation.createdAt, session.timezone, locale) }).split('{agent}');

  return (
    <>
      <p className="mb-2 text-sm text-muted">
        <Link href="/app/conversations" className="hover:text-brand"><T>Conversations</T></Link> <span aria-hidden="true">/</span>
      </p>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h1 dir="auto" className="keep-side min-w-0 flex-1 truncate text-2xl font-semibold tracking-tight">{conversation.title}</h1>
        {conversation.channel === 'sandbox' && <Badge><T>Sandbox</T></Badge>}
        {conversation.channel === 'widget' && <Badge tone="brand"><T>Website</T></Badge>}
                    {conversation.channel === 'whatsapp' && <Badge tone="ok"><T>WhatsApp</T></Badge>}
        <StatusBadge status={conversation.status} />
      </div>
      <p className="mb-4 text-sm text-muted">
        {beforeAgent}<Link href={`/app/employees/${conversation.agentId}`} className="font-medium text-ink hover:text-brand">{conversation.agentName}</Link>{afterAgent}
      </p>
      {conversation.channel === 'widget' && (
        <p className="mb-4 text-sm text-muted">
          <T>Started by an anonymous visitor on your website.</T> {conversation.status === 'closed' ? '' : t('New messages appear here on their own.')}
        </p>
      )}
      {conversation.channel === 'whatsapp' && (
        <Notice tone="info" title="A WhatsApp conversation" className="mb-4">
          The customer wrote to your WhatsApp number. The AI employee answers from public-approved knowledge only. If you take over, your replies are sent to the customer on WhatsApp.
        </Notice>
      )}
      {(conversation.channel === 'widget' || conversation.channel === 'whatsapp') && conversation.status !== 'closed' && <AutoRefresh />}
      {conversation.status === 'human' && (
        <Notice tone="warn" title="A team member has this conversation" className="mb-4">The AI employee is paused here until it is returned.</Notice>
      )}
      <Card>
        <div className="space-y-4 px-4 py-5 sm:px-5">
          {messages.map((message) => (
            <MessageBubble key={message.id} message={message} agentName={conversation.agentName} />
          ))}
        </div>
        {conversation.channel !== 'sandbox' && <ConversationControls conversationId={conversation.id} status={conversation.status} canWrite={can(session.role, 'conversations:write')} />}
      </Card>
    </>
  );
}
