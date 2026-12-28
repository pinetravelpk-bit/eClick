import { ChannelManager } from '@/components/channel-manager';
import { PageHeader } from '@/components/ui';
import { requireSession } from '@/lib/page-session';
import { listAgents } from '@/server/agents';
import { can } from '@/server/auth/rbac';
import { listChannels, listOutbound } from '@/server/channels';
import { secretStorageAvailable } from '@/server/crypto';

export const metadata = { title: 'Channels' };

export default async function ChannelsPage() {
  const session = await requireSession('messages:send');
  const canManage = can(session.role, 'channels:manage');
  const [channels, outbound, agents] = await Promise.all([listChannels(session.orgId), listOutbound(session.orgId), listAgents(session.orgId)]);
  // People who cannot manage channels see what is on and the sent log, not the connection details.
  const visible = canManage ? channels : channels.map(({ provider, channel, enabled, configured }) => ({ provider, channel, enabled, configured }));
  return (
    <>
      <PageHeader eyebrow="Organization" title="Channels" description="Where customers can reach you besides the website chat, and how your team writes back." />
      <ChannelManager
        channels={visible}
        outbound={outbound}
        canManage={canManage}
        storageReady={secretStorageAvailable()}
        employees={agents.filter((agent) => agent.status !== 'archived').map((agent) => ({ id: agent.id, name: agent.name }))}
        timezone={session.timezone}
      />
    </>
  );
}
