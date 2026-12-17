import { useEffect, useState } from 'react';
import {
  ArchiveRestore,
  ChevronRight,
  FileText,
  FolderOpen,
  History as HistoryIcon,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  UserMinus,
  Users,
} from 'lucide-react';
import {
  ApiError,
  type Call,
  type Draft,
  type Note,
  type Page,
  type Member,
  type User,
  type Team,
  type History,
  type Invite,
} from './api';
import { loadHistory, restoreFromHistory } from './history';
import { Modal, Pager, CopyValue, timestamp } from './Controls';

type Props = {
  call: Call;
  user: User;
  busy: boolean;
  error: string;
  dirty: boolean;
  run: (action: () => Promise<void>) => void;
  setDirty: (value: boolean) => void;
  clearError: () => void;
};
type Panel = 'members' | 'team' | 'join' | 'history';
const blank = { title: '', content: '' };
const initial = { deleted: false, search: '', page: 1 };

export function Workspace({ call, user, run, busy, error, dirty, setDirty, clearError }: Props) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [team, setTeam] = useState<Team>();
  const [members, setMembers] = useState<Member[]>([]);
  const [list, setList] = useState<Page<Note>>();
  const [filter, setFilter] = useState(initial);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState<Note>();
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Draft>(blank);
  const [conflict, setConflict] = useState<Note>();
  const [panel, setPanel] = useState<Panel>();
  const [invite, setInvite] = useState<Invite>();
  const [history, setHistory] = useState<History & { refreshed?: boolean }>();
  const teamId = team?.id;
  const owner = members.some((m) => m.user.id === user.id && m.role === 'OWNER');
  const byline = (id: string) =>
    members.find((m) => m.user.id === id)?.user.email ?? 'Former member';
  const notice = error && (
    <div className="error" role="alert">
      {error}
    </div>
  );

  function show(next?: Panel) {
    clearError();
    setPanel(next);
    setInvite(undefined);
  }
  function select(item?: Note, create = false) {
    setNote(item);
    setCreating(create);
    setDraft(item ? { title: item.title, content: item.content } : blank);
    setConflict(undefined);
    setDirty(false);
  }
  function change(next: Draft) {
    setDraft(next);
    setDirty(next.title !== (note?.title ?? '') || next.content !== (note?.content ?? ''));
  }
  function canLeave() {
    return !dirty || confirm('Discard unsaved changes?');
  }

  async function loadList(id: string, next: typeof initial, openFirst = true) {
    const query: Record<string, string> = {
      page: String(next.page),
      limit: '12',
      deleted: String(next.deleted),
    };
    if (next.search) query.search = next.search;
    const result = await call('notes', { teamId: id, query });
    if (!result.data.length && next.page > 1) {
      await loadList(id, { ...next, page: Math.max(1, result.pagination.totalPages) }, openFirst);
      return;
    }
    setList(result);
    setFilter(next);
    setSearch(next.search);
    if (openFirst) {
      const first = result.data[0];
      select(
        first && !next.deleted
          ? (await call('note', { teamId: id, noteId: first.id })).data
          : first,
      );
    }
  }
  async function loadTeams(preferred?: string) {
    const result = await call('teams');
    setTeams(result.data);
    const id = result.data.find((t) => t.id === preferred)?.id ?? result.data[0]?.id;
    select();
    setList(undefined);
    setTeam(undefined);
    setMembers([]);
    setSearch('');
    setFilter(initial);
    if (!id) return;
    const current = await call('team', { teamId: id });
    setTeam(current.data);
    setMembers((await call('members', { teamId: id })).data);
    await loadList(id, initial);
  }
  useEffect(() => {
    run(() => loadTeams());
  }, []);
  function browse(next: typeof initial) {
    if (teamId && canLeave()) run(() => loadList(teamId, next));
  }
  function openNote(item: Note) {
    if (!canLeave()) return;
    run(async () =>
      select(item.deletedAt ? item : (await call('note', { teamId, noteId: item.id })).data),
    );
  }
  async function save() {
    if (!teamId) return;
    try {
      const saved = note
        ? await call('edit', { teamId, noteId: note.id, body: { ...draft, version: note.version } })
        : await call('create', { teamId, body: draft });
      select(saved.data);
      await loadList(teamId, initial, false);
    } catch (err) {
      if (note && err instanceof ApiError && err.code === 'VERSION_CONFLICT') {
        setConflict((await call('note', { teamId, noteId: note.id })).data);
        return;
      }
      throw err;
    }
  }
  async function trash() {
    if (!note || !teamId || !confirm('Move this note to trash? Unsaved changes will be discarded.'))
      return;
    await call('trash', {
      teamId,
      noteId: note.id,
      query: { version: String(note.version), trashGeneration: String(note.trashGeneration) },
    });
    select();
    await loadList(teamId, filter);
  }
  async function emptyTrash() {
    if (!team || !owner || !filter.deleted || filter.search) return;
    if (
      !confirm(
        `Empty the trash for “${team.name}”? This permanently deletes all trashed notes across every page and their revision history. This cannot be undone.`,
      )
    )
      return;
    await call('emptyTrash', { teamId: team.id });
    setList(undefined);
    setHistory(undefined);
    if (!creating) select();
    await loadList(team.id, { ...initial, deleted: true }, !creating);
  }
  async function revisions(page = 1) {
    if (!teamId || !note) return;
    setHistory(await loadHistory(call, { teamId, noteId: note.id }, page));
    show('history');
  }
  async function restore(revision: number) {
    if (!teamId || !note || !history) return;
    const result = await restoreFromHistory(
      call,
      { teamId, noteId: note.id },
      history,
      revision,
      confirm,
    );
    if (!result) return;
    if (result.kind === 'changed') {
      setHistory({ ...result.history, refreshed: true });
      return;
    }
    show();
    if (history.current.deletedAt && dirty) {
      // A teammate may have edited the saved text before trashing it.
      setNote(result.note);
      setConflict(result.note);
    } else {
      select(result.note);
    }
    await loadList(teamId, initial, false);
  }
  async function teamAction(data: FormData) {
    if (panel === 'members') {
      setInvite((await call('invite', { teamId, body: { email: data.get('email') } })).data);
      return;
    }
    if (!canLeave()) return;
    let id;
    if (panel === 'team')
      id = (await call('createTeam', { body: { name: data.get('name') } })).data.id;
    else {
      id = String(data.get('teamId')).trim();
      await call('join', { teamId: id, body: { token: String(data.get('token')).trim() } });
    }
    show();
    await loadTeams(id);
  }
  async function remove(member: Member) {
    if (!confirm('Remove ' + member.user.email + ' from this team?')) return;
    await call('remove', { teamId, userId: member.user.id });
    setMembers((await call('members', { teamId })).data);
  }

  return (
    <main>
      <fieldset className="shell" disabled={busy}>
        <aside className="sidebar">
          <div className="row">
            <select
              aria-label="Team"
              value={teamId ?? ''}
              onChange={(e) => {
                const id = e.target.value;
                if (canLeave()) run(() => loadTeams(id));
              }}
            >
              {!team && <option value="">Choose team</option>}
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <button
              title="Refresh teams and notes"
              aria-label="Refresh teams and notes"
              onClick={() => {
                if (canLeave()) run(() => loadTeams(teamId));
              }}
            >
              <RefreshCw />
            </button>
          </div>
          <div className="row teamActions">
            <button onClick={() => show('team')}>
              <Plus /> Create team
            </button>
            <button onClick={() => show('join')}>Join team</button>
          </div>
          {team && (
            <>
              <button
                className="roster"
                onClick={() =>
                  run(async () => {
                    setMembers((await call('members', { teamId })).data);
                    show('members');
                  })
                }
              >
                <Users />
                Members · {members.length}
                <small className="push">{owner ? 'Owner' : 'Member'}</small>
                <ChevronRight />
              </button>
              <button
                className="primary"
                onClick={() => {
                  if (canLeave()) {
                    clearError();
                    select(undefined, true);
                  }
                }}
              >
                <Plus />
                New note
              </button>
              <div className="row tabs">
                <button className={!filter.deleted ? 'chosen' : ''} onClick={() => browse(initial)}>
                  <FileText />
                  Notes
                </button>
                <button
                  className={filter.deleted ? 'chosen' : ''}
                  onClick={() => browse({ ...initial, deleted: true })}
                >
                  <Trash2 />
                  Trash
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  browse({ ...filter, page: 1, search: search.trim() });
                }}
              >
                <span className="input">
                  <input
                    type="search"
                    aria-label="Search notes"
                    placeholder="Search notes"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <button aria-label="Search">
                    <Search />
                  </button>
                </span>
              </form>
              {filter.deleted && (
                <div className="trashActions">
                  <small>Notes and their history are permanently deleted after 30 days.</small>
                  {owner && (
                    <>
                      <button
                        className="danger"
                        disabled={!!filter.search || !list?.pagination.total}
                        onClick={() => run(emptyTrash)}
                      >
                        <Trash2 /> Empty Trash
                      </button>
                      {filter.search && (
                        <small>Clear the search to empty the entire team’s trash.</small>
                      )}
                    </>
                  )}
                </div>
              )}
              <div className="noteList">
                {list?.data.map((item) => (
                  <button
                    className={note?.id === item.id ? 'active' : ''}
                    key={item.id}
                    onClick={() => openNote(item)}
                  >
                    <strong>{item.title}</strong>
                    <span>{item.content || 'Empty note'}</span>
                    <small>
                      {item.deletedAt
                        ? `Trashed ${timestamp(item.deletedAt)}`
                        : timestamp(item.updatedAt)}{' '}
                      · v{item.version}
                    </small>
                  </button>
                ))}
                {list && !list.data.length && (
                  <p>
                    {filter.deleted && !filter.search ? 'Trash is empty.' : 'No matching notes.'}
                  </p>
                )}
              </div>
              <Pager result={list} go={(page) => browse({ ...filter, page })} />
            </>
          )}
        </aside>
        <section className="desk">
          {!panel && notice}
          {note || creating ? (
            <>
              <div className="row toolbar">
                <span>
                  {creating
                    ? 'New note'
                    : note?.deletedAt
                      ? 'In trash'
                      : dirty
                        ? 'Unsaved changes'
                        : 'Saved'}
                </span>
                {note && (
                  <>
                    <small>v{note.version}</small>
                    <button className="push" onClick={() => run(() => revisions())}>
                      {note.deletedAt ? <ArchiveRestore /> : <HistoryIcon />}
                      {note.deletedAt ? 'Recover' : 'History'}
                    </button>
                    {!note.deletedAt && (owner || user.id === note.authorId) && (
                      <button
                        className="danger"
                        title="Move to trash"
                        aria-label="Move to trash"
                        onClick={() => run(trash)}
                      >
                        <Trash2 />
                      </button>
                    )}
                  </>
                )}
                {!note?.deletedAt && (
                  <button
                    className={'primary ' + (creating ? 'push' : '')}
                    disabled={!!conflict || (!creating && !dirty)}
                    onClick={() => run(save)}
                  >
                    <Save />
                    Save
                  </button>
                )}
              </div>
              {conflict && (
                <div className="compare">
                  <strong>Review saved version {conflict.version}</strong>
                  <p>
                    Compare the latest text with your draft below. Merge your changes before saving.
                  </p>
                  <pre>
                    {conflict.title}
                    {'\n'}
                    {conflict.content}
                  </pre>
                  <div className="row">
                    <button onClick={() => select(conflict)}>Discard draft and use latest</button>
                    <button
                      className="primary"
                      onClick={() => {
                        setNote(conflict);
                        setConflict(undefined);
                        setDirty(true);
                      }}
                    >
                      Keep draft for review
                    </button>
                  </div>
                </div>
              )}
              <div className="paper">
                <input
                  aria-label="Note title"
                  placeholder="Untitled note"
                  value={draft.title}
                  readOnly={!!note?.deletedAt}
                  onChange={(e) => change({ ...draft, title: e.target.value })}
                />
                {note && (
                  <p>
                    By {byline(note.authorId)} · Updated {timestamp(note.updatedAt)}
                  </p>
                )}
                <textarea
                  aria-label="Note content"
                  readOnly={!!note?.deletedAt}
                  placeholder="Start writing…"
                  value={draft.content}
                  onChange={(e) => change({ ...draft, content: e.target.value })}
                />
              </div>
            </>
          ) : (
            <div className="empty">
              <FolderOpen size={44} />
              <h2>
                {busy
                  ? 'Loading…'
                  : filter.deleted
                    ? filter.search
                      ? 'No matching notes'
                      : 'Trash is empty'
                    : team
                      ? 'No notes selected'
                      : 'Choose a team'}
              </h2>
              <p>
                {filter.deleted
                  ? filter.search
                    ? 'Clear your search to see all trashed notes.'
                    : 'Return to Notes to continue working.'
                  : team
                    ? 'Select a note or start a new one.'
                    : 'Create a team or join one with an invitation.'}
              </p>
            </div>
          )}
        </section>
      </fieldset>
      {panel && (
        <Modal
          key={
            panel === 'history'
              ? `${history?.currentVersion}-${history?.current.trashGeneration}`
              : panel
          }
          title={
            {
              members: 'Team members',
              team: 'Create team',
              join: 'Join team',
              history: history?.current.deletedAt ? 'Recover note' : 'Revision history',
            }[panel]
          }
          busy={busy}
          close={() => show()}
        >
          {notice}
          {panel === 'history' && history ? (
            <>
              {history.refreshed ? (
                <div role="alert" className="error">
                  The note changed. Nothing was restored. Review the latest version and choose
                  again.
                </div>
              ) : (
                (history.currentVersion !== note?.version ||
                  history.current.trashGeneration !== note?.trashGeneration) && (
                  <p role="status">
                    Your editor is out of date. Review the latest version below before restoring.
                  </p>
                )
              )}
              <article>
                <strong>
                  Current version {history.currentVersion}
                  {history.current.deletedAt ? ' · In trash' : ''}
                </strong>
                <pre>
                  {history.current.title}
                  {'\n'}
                  {history.current.content}
                </pre>
              </article>
              {history.current.deletedAt ? (
                <>
                  <p>Recover the latest saved text to access earlier versions.</p>
                  <button
                    className="primary"
                    onClick={() => run(() => restore(history.currentVersion))}
                  >
                    <ArchiveRestore /> Recover latest version
                  </button>
                </>
              ) : (
                <>
                  <p>Earlier versions · Up to 100 saved snapshots</p>
                  {!history.data.length && <p>No previous versions yet.</p>}
                  {history.data.map((item) => (
                    <article key={item.version}>
                      <div className="row">
                        <strong>Version {item.version}</strong>
                        <button className="push" onClick={() => run(() => restore(item.version))}>
                          <ArchiveRestore />
                          Restore
                        </button>
                      </div>
                      <small>
                        Archived by {byline(item.archivedById)} · {timestamp(item.archivedAt)}
                      </small>
                      <pre>
                        {item.title}
                        {'\n'}
                        {item.content}
                      </pre>
                    </article>
                  ))}
                  <Pager result={history} go={(page) => run(() => revisions(page))} />
                </>
              )}
            </>
          ) : (
            <>
              {panel === 'members' &&
                members.map((m) => (
                  <div className="row person" key={m.user.id}>
                    <span>{m.user.email}</span>
                    <small className="push">{m.role}</small>
                    {owner && m.role !== 'OWNER' && (
                      <button
                        className="danger"
                        aria-label={'Remove ' + m.user.email}
                        onClick={() => run(() => remove(m))}
                      >
                        <UserMinus />
                      </button>
                    )}
                  </div>
                ))}
              {(panel !== 'members' || owner) && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    run(() => teamAction(data));
                  }}
                >
                  {panel === 'team' && (
                    <label>
                      Team name
                      <input required name="name" />
                    </label>
                  )}
                  {panel === 'join' && (
                    <>
                      <label>
                        Team ID
                        <input required name="teamId" />
                      </label>
                      <label>
                        Invitation token
                        <input required type="password" name="token" />
                      </label>
                    </>
                  )}
                  {panel === 'members' && (
                    <label>
                      Teammate email
                      <input
                        required
                        type="email"
                        name="email"
                        onChange={() => setInvite(undefined)}
                      />
                    </label>
                  )}
                  <button className="primary">
                    {panel === 'members'
                      ? 'Create invitation'
                      : panel === 'join'
                        ? 'Accept invitation'
                        : 'Create team'}
                  </button>
                </form>
              )}
              {invite && teamId && (
                <section key={invite.token} className="invitation">
                  <p>Share privately. Expires {timestamp(invite.expiresAt)}.</p>
                  <CopyValue label="Team ID" value={teamId} />
                  <CopyValue label="Invitation token" value={invite.token} />
                </section>
              )}
            </>
          )}
        </Modal>
      )}
    </main>
  );
}
