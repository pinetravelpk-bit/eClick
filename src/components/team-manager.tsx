'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { useAction } from '@/lib/use-action';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, Select, Table } from './ui';

type Member = { userId: string; name: string; email: string; role: string; joinedAt: string | Date };
type Invitation = { id: string; email: string; role: string; expiresAt: string | Date };
type RoleInfo = { id: string; label: string; description: string };

type SharedLink = { kind: 'invitation' | 'reset'; who: string; link: string; emailed: boolean };

export function TeamManager({ members, invitations, roles, me, myRole, canManage, emailEnabled }: { members: Member[]; invitations: Invitation[]; roles: RoleInfo[]; me: string; myRole: string; canManage: boolean; emailEnabled: boolean }) {
  const router = useRouter();
  const { run, error, isPending } = useAction();
  const [invite, setInvite] = useState({ email: '', role: 'operator' });
  const [link, setLink] = useState<SharedLink | null>(null);
  const [copied, setCopied] = useState(false);
  // Only an owner may grant or touch the owner role; the server enforces the same rule.
  const assignable = roles.filter((role) => role.id !== 'owner' || myRole === 'owner');
  const label = (id: string) => roles.find((role) => role.id === id)?.label ?? id;

  async function send(event: FormEvent) {
    event.preventDefault();
    const created = await run('invite', () => api<{ email: string; link: string; emailed: boolean }>('POST', '/invitations', invite));
    if (created) {
      setLink({ kind: 'invitation', who: created.email, link: created.link, emailed: created.emailed });
      setCopied(false);
      setInvite({ email: '', role: 'operator' });
      router.refresh();
    }
  }

  async function act(key: string, action: () => Promise<unknown>) {
    await run(key, action);
    router.refresh();
  }

  async function resetLink(member: Member) {
    const ok = window.confirm(`Create a password reset link for ${member.name}? Whoever opens the link can set a new password for this account, so give it only to ${member.name}. It works once, for 60 minutes.`);
    if (!ok) return;
    const created = await run(`reset-${member.userId}`, () => api<{ link: string }>('POST', `/members/${member.userId}/reset-link`));
    if (created) {
      setLink({ kind: 'reset', who: member.name, link: created.link, emailed: false });
      setCopied(false);
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-5">
      {error && <Notice tone="danger" title={error} />}

      {link && (
        <Notice tone="ok" title={link.kind === 'invitation' ? `Invitation link for ${link.who}` : `Password reset link for ${link.who}`} className="scroll-mt-24">
          <p data-link-note>
            {link.kind === 'reset'
              ? 'This link is shown only once and works for 60 minutes. Give it to them privately — anyone who has it can set a new password for this account.'
              : link.emailed
                ? 'The invitation was emailed to them. The link is also shown here once, in case the email does not arrive.'
                : 'No email was sent. This link is shown only once: send it to them privately.'}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <label className="min-w-0 flex-1 basis-64">
              <span className="sr-only">{link.kind === 'invitation' ? 'Invitation link' : 'Password reset link'}</span>
              <Input readOnly value={link.link} onFocus={(event) => event.currentTarget.select()} className="font-mono text-xs" data-shared-link={link.kind} />
            </label>
            <Button variant="secondary" onClick={copy}>
              {copied ? 'Copied' : 'Copy link'}
            </Button>
          </div>
        </Notice>
      )}

      <Card>
        <CardHeader title="Members" />
        <Table>
          <thead>
            <tr>
              <th>Person</th>
              <th>Role</th>
              <th>Joined</th>
              {canManage && <th className="text-right">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {members.map((member) => {
              const locked = member.userId === me || (member.role === 'owner' && myRole !== 'owner');
              return (
                <tr key={member.userId}>
                  <td>
                    <p className="font-medium">
                      {member.name} {member.userId === me && <Badge>You</Badge>}
                    </p>
                    <p className="text-xs text-muted">{member.email}</p>
                  </td>
                  <td>
                    {canManage && !locked ? (
                      <label>
                        <span className="sr-only">Role for {member.name}</span>
                        <Select value={member.role} disabled={isPending(`role-${member.userId}`)} onChange={(event) => act(`role-${member.userId}`, () => api('PATCH', `/members/${member.userId}`, { role: event.target.value }))} className="h-9 w-36">
                          {assignable.map((role) => (
                            <option key={role.id} value={role.id}>
                              {role.label}
                            </option>
                          ))}
                        </Select>
                      </label>
                    ) : (
                      label(member.role)
                    )}
                  </td>
                  <td className="whitespace-nowrap text-sm text-muted">{formatDate(member.joinedAt)}</td>
                  {canManage && (
                    <td className="text-right">
                      {!locked && (
                        <Button variant="ghost" size="sm" busy={isPending(`reset-${member.userId}`)} onClick={() => resetLink(member)}>
                          Reset password
                        </Button>
                      )}
                      {!locked && (
                        <Button
                          variant="ghost"
                          size="sm"
                          busy={isPending(`remove-${member.userId}`)}
                          onClick={() => window.confirm(`Remove ${member.name} from this organization? They are signed out immediately.`) && act(`remove-${member.userId}`, () => api('DELETE', `/members/${member.userId}`))}
                        >
                          Remove
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Card>

      {canManage && (
        <Card>
          <CardHeader
            title="Invite someone"
            description={
              emailEnabled
                ? 'Creates a one-time link that is valid for 7 days and emails it to them. The link is also shown here once.'
                : 'Creates a one-time link that is valid for 7 days. No email is sent — email is not set up on this server — so share the link yourself.'
            }
          />
          <form onSubmit={send} className="grid gap-4 p-5 sm:grid-cols-[1fr_200px_auto] sm:items-end">
            <Field label="Email">
              <Input type="email" value={invite.email} onChange={(event) => setInvite({ ...invite, email: event.target.value })} required maxLength={150} autoComplete="off" placeholder="name@company.com" />
            </Field>
            <Field label="Role">
              <Select value={invite.role} onChange={(event) => setInvite({ ...invite, role: event.target.value })}>
                {assignable.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="submit" busy={isPending('invite')} disabled={!invite.email.trim()}>
              {emailEnabled ? 'Send invitation' : 'Create invitation link'}
            </Button>
          </form>
          <div className="border-t border-line-soft">
            {invitations.length === 0 ? (
              <EmptyState title="No pending invitations" />
            ) : (
              <ul className="divide-y divide-line-soft">
                {invitations.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                    <span className="min-w-0 flex-1 basis-48 font-medium">{item.email}</span>
                    <Badge>{label(item.role)}</Badge>
                    <span className="text-xs text-muted">expires {formatDate(item.expiresAt)}</span>
                    <Button variant="ghost" size="sm" busy={isPending(`revoke-${item.id}`)} onClick={() => act(`revoke-${item.id}`, () => api('DELETE', `/invitations/${item.id}`))}>
                      Revoke
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="What each role can do" />
        <dl className="divide-y divide-line-soft">
          {roles.map((role) => (
            <div key={role.id} className="grid gap-1 px-5 py-3 sm:grid-cols-[140px_1fr]">
              <dt className="font-medium">{role.label}</dt>
              <dd className="text-sm text-muted">{role.description}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
