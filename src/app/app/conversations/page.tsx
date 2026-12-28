import { T } from '@/components/i18n';
import Link from 'next/link';
import { AutoRefresh } from '@/components/auto-refresh';
import { NewConversation } from '@/components/new-conversation';
import { Badge, Card, CardHeader, EmptyState, PageHeader, StatusBadge } from '@/components/ui';
import { requireSession } from '@/lib/page-session';
import { timeAgo } from '@/lib/format';
import { translator } from '@/lib/i18n';
import { getLocale } from '@/lib/i18n-server';
import { listAgents } from '@/server/agents';
import { can } from '@/server/auth/rbac';
import { listConversations } from '@/server/conversations';

export const metadata = { title: 'Conversations' };

export default async function ConversationsPage() {
  const session = await requireSession('conversations:read');
  const [conversations, agents] = await Promise.all([listConversations(session.orgId), listAgents(session.orgId)]);
  const active = agents.filter((agent) => agent.status === 'active');
  const canWrite = can(session.role, 'conversations:write');
  const locale = await getLocale();
  const t = translator(locale);
  const count = (value: number) => value.toLocaleString('en');
  return (
    <>
      <PageHeader eyebrow="Inbox" title="Conversations" description="Every conversation with its sources and actions. Take one over to pause the AI and reply yourself." />
      {/* Website visitors start conversations at any time: keep the list current. */}
      <AutoRefresh seconds={10} />
      <div className="space-y-5">
        {canWrite && active.length > 0 && <NewConversation agents={active.map(({ id, name }) => ({ id, name }))} />}
        <Card>
          <CardHeader title="History" description={conversations.length ? (conversations.length === 1 ? t('{n} conversation', { n: 1 }) : t('{n} conversations', { n: count(conversations.length) })) : undefined} />
          {conversations.length === 0 ? (
            <EmptyState title="No conversations yet">
              {active.length === 0 ? 'Activate an AI employee first, then start a conversation here or test it in the builder.' : 'Start a conversation above to see it here. Conversations from your website chat appear here too.'}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-line-soft">
              {conversations.map((conversation) => (
                <li key={conversation.id}>
                  <Link href={`/app/conversations/${conversation.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-3 hover:bg-paper/70">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="truncate font-medium">{conversation.title}</p>
                      <p className="text-xs text-muted">
                        {t('{agent} · {messages} · {when}', {
                          agent: conversation.agentName,
                          messages: conversation.messageCount === 1 ? t('{n} message', { n: 1 }) : t('{n} messages', { n: count(conversation.messageCount) }),
                          when: timeAgo(conversation.updatedAt, Date.now(), locale),
                        })}
                      </p>
                    </div>
                    {conversation.channel === 'sandbox' && <Badge><T>Sandbox</T></Badge>}
                    {conversation.channel === 'widget' && <Badge tone="brand"><T>Website</T></Badge>}
                    {conversation.channel === 'whatsapp' && <Badge tone="ok"><T>WhatsApp</T></Badge>}
                    <StatusBadge status={conversation.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
