import { useState } from 'react';
import { ArrowRightLeft, LogOut, MailPlus, Trash2, UserMinus } from 'lucide-react';
import type { Call, Invite, Member, PendingInvite, Team, User } from './api';
import { CopyValue, timestamp } from './Controls';

type Props = {
  team: Team;
  user: User;
  members: Member[];
  owner: boolean;
  call: Call;
  run: (action: () => Promise<void>) => void;
  onRename: (team: Team) => void;
  onMembers: (members: Member[]) => void;
  clearError: () => void;
  canLeave: () => boolean;
  afterExit: () => Promise<void>;
};

type Section = 'Members' | 'Invitations' | 'Settings';

export function TeamManager({
  team,
  user,
  members,
  owner,
  call,
  run,
  onRename,
  onMembers,
  clearError,
  canLeave,
  afterExit,
}: Props) {
  const teamId = team.id;
  const [section, setSection] = useState<Section>('Members');
  const [name, setName] = useState(team.name);
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState<PendingInvite[]>([]);
  const [invite, setInvite] = useState<Invite & { email: string }>();
  const [successor, setSuccessor] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [status, setStatus] = useState('');
  const candidates = members.filter((member) => member.role === 'MEMBER');
  const sections: Section[] = owner
    ? ['Members', 'Invitations', 'Settings']
    : ['Members', 'Settings'];

  async function refreshInvites() {
    const { data } = await call('invitations', { teamId });
    setPending(data);
    setInvite((current) =>
      data.some((item) => item.email === current?.email && item.expiresAt === current.expiresAt)
        ? current
        : undefined,
    );
  }
  function open(next: Section) {
    clearError();
    setStatus('');
    setConfirmation('');
    setSuccessor('');
    setSection(next);
    if (next === 'Invitations') run(refreshInvites);
    if (next === 'Members') run(async () => onMembers((await call('members', { teamId })).data));
  }
  async function remove(member: Member) {
    if (
      !confirm(`Remove ${member.user.email} from ${team.name}? Their notes will stay in the team.`)
    )
      return;
    await call('remove', { teamId, userId: member.user.id });
    onMembers(members.filter((m) => m.user.id !== member.user.id));
  }
  async function issue(address: string) {
    const recipient = address.trim().toLowerCase();
    if (
      pending.some((item) => item.email === recipient) &&
      !confirm(`Replace the invitation for ${recipient}? The previous token will stop working.`)
    )
      return;
    const result = await call('invite', { teamId, body: { email: recipient } });
    setInvite({ ...result.data, email: recipient });
    setEmail('');
    await refreshInvites();
  }
  async function revoke(address: string) {
    if (!confirm(`Revoke the current invitation for ${address}?`)) return;
    await call('revoke', { teamId, body: { email: address } });
    if (invite?.email === address) setInvite(undefined);
    setPending(pending.filter((item) => item.email !== address));
  }
  async function rename() {
    const updated = await call('renameTeam', { teamId, body: { name } });
    onRename(updated.data);
    setName(updated.data.name);
    setConfirmation('');
    setStatus('Team name updated.');
  }
  async function transfer() {
    const target = candidates.find((m) => m.user.id === successor);
    if (
      !target ||
      !confirm(
        `Transfer ownership of ${team.name} to ${target.user.email}? You will become a member and lose owner permissions.`,
      )
    )
      return;
    await call('transfer', { teamId, body: { userId: successor } });
    setInvite(undefined);
    setPending([]);
    setSection('Members');
    setStatus(`${target.user.email} is now the owner.`);
    onMembers(members.map((m) => ({ ...m, role: m.user.id === successor ? 'OWNER' : 'MEMBER' })));
  }
  async function exitTeam() {
    if (owner) {
      if (confirmation !== team.name || !canLeave()) return;
      await call('deleteTeam', { teamId, body: { confirmName: confirmation } });
    } else {
      if (!confirm(`Leave ${team.name}? You will need a new invitation to rejoin.`) || !canLeave())
        return;
      await call('leaveTeam', { teamId });
    }
    await afterExit();
  }

  return (
    <div className="teamManager">
      <div className="teamSummary row">
        <strong>{team.name}</strong>
        <small className="push">{owner ? 'Owner' : 'Member'}</small>
      </div>
      <div className="row tabs teamTabs">
        {sections.map((item) => (
          <button
            key={item}
            className={section === item ? 'chosen' : ''}
            aria-pressed={section === item}
            onClick={() => open(item)}
          >
            {item}
          </button>
        ))}
      </div>
      {status && <p role="status">{status}</p>}
      {section === 'Members' && (
        <>
          {members.map((m) => (
            <div key={m.user.id} className="row person">
              <span className="avatar" aria-hidden="true">
                {m.user.email[0].toUpperCase()}
              </span>
              <span>
                {m.user.email}
                {m.user.id === user.id && <small> · You</small>}
              </span>
              <small className="push">{m.role === 'OWNER' ? 'Owner' : 'Member'}</small>
              {owner && m.role === 'MEMBER' && (
                <button
                  className="danger"
                  aria-label={'Remove ' + m.user.email}
                  title="Remove member"
                  onClick={() => run(() => remove(m))}
                >
                  <UserMinus />
                </button>
              )}
            </div>
          ))}
          {owner && (
            <button className="primary full" onClick={() => open('Invitations')}>
              <MailPlus /> Invite teammate
            </button>
          )}
        </>
      )}
      {section === 'Invitations' && owner && (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(() => issue(email));
            }}
          >
            <label>
              Teammate email
              <input
                type="email"
                required
                placeholder="teammate@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <button className="primary">
              <MailPlus /> Create invitation
            </button>
          </form>
          {invite && (
            <section className="inviteResult" key={invite.token}>
              <strong>Invitation for {invite.email}</strong>
              <p>
                Share these privately before {timestamp(invite.expiresAt)}. Copy the token before
                closing this dialog.
              </p>
              <CopyValue label="Team ID" value={teamId} />
              <CopyValue label="Invitation token" value={invite.token} />
            </section>
          )}
          <h3>Pending invitations · {pending.length}</h3>
          {!pending.length && <p>No pending invitations.</p>}
          {pending.map((item) => (
            <div key={item.email} className="row person pending">
              <span>
                {item.email}
                <small>Expires {timestamp(item.expiresAt)}</small>
              </span>
              <div className="row push">
                <button onClick={() => run(() => issue(item.email))}>Reissue</button>
                <button className="danger" onClick={() => run(() => revoke(item.email))}>
                  Revoke
                </button>
              </div>
            </div>
          ))}
        </>
      )}
      {section === 'Settings' && (
        <>
          <CopyValue label="Team ID" value={teamId} />
          {owner ? (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run(rename);
                }}
              >
                <label>
                  Team name
                  <input
                    required
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setStatus('');
                    }}
                  />
                </label>
                <button className="primary" disabled={!name.trim() || name.trim() === team.name}>
                  Rename team
                </button>
              </form>
              <section className="teamAction">
                <h3>Transfer ownership</h3>
                {candidates.length ? (
                  <>
                    <label>
                      New owner
                      <select value={successor} onChange={(e) => setSuccessor(e.target.value)}>
                        <option value="">Choose a member</option>
                        {candidates.map((m) => (
                          <option value={m.user.id} key={m.user.id}>
                            {m.user.email}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button className="full" disabled={!successor} onClick={() => run(transfer)}>
                      <ArrowRightLeft />
                      Transfer ownership
                    </button>
                  </>
                ) : (
                  <p>Invite a member before transferring ownership.</p>
                )}
              </section>
              <details
                className="teamAction"
                onToggle={(e) => {
                  if (!e.currentTarget.open) setConfirmation('');
                }}
              >
                <summary>Delete team</summary>
                <p>
                  This permanently deletes all notes, trash, revision history, invitations and
                  memberships for everyone. This cannot be undone.
                </p>
                <label>
                  Type <strong>{team.name}</strong> to confirm
                  <input
                    autoComplete="off"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                  />
                </label>
                <button
                  className="danger full"
                  disabled={confirmation !== team.name}
                  onClick={() => run(exitTeam)}
                >
                  <Trash2 /> Permanently delete team
                </button>
              </details>
            </>
          ) : (
            <section className="teamAction">
              <p>Your notes will stay with the team. You will need a new invitation to rejoin.</p>
              <button className="danger full" onClick={() => run(exitTeam)}>
                <LogOut /> Leave team
              </button>
            </section>
          )}
        </>
      )}
    </div>
  );
}
