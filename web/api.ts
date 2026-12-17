export type User = { id: string; email: string };
export type Team = { id: string; name: string };
export type Member = { role: 'MEMBER' | 'OWNER'; user: User };
export type PendingInvite = { email: string; expiresAt: string };
export type Invite = { token: string; expiresAt: string };
export type Draft = { title: string; content: string };
export type Note = Draft & {
  id: string;
  authorId: string;
  version: number;
  trashGeneration: number;
  updatedAt: string;
  deletedAt: string | null;
};
export type Page<T> = {
  data: T[];
  pagination: { page: number; totalPages: number; total: number };
};
export type History = Page<
  Draft & { version: number; archivedAt: string; archivedById: string }
> & {
  currentVersion: number;
  current: Pick<Note, 'title' | 'content' | 'deletedAt' | 'trashGeneration'>;
};
type Result<T> = { data: T };
type Responses = {
  health: Result<{ status: string }>;
  register: Result<User>;
  login: Result<{ token: string }>;
  me: Result<User>;
  teams: Result<Team[]>;
  team: Result<Team>;
  createTeam: Result<Team>;
  renameTeam: Result<Team>;
  deleteTeam: null;
  leaveTeam: null;
  transfer: null;
  invitations: Result<PendingInvite[]>;
  revoke: null;
  members: Result<Member[]>;
  invite: Result<Invite>;
  join: Result<Member>;
  remove: null;
  notes: Page<Note>;
  create: Result<Note>;
  note: Result<Note>;
  edit: Result<Note>;
  trash: null;
  emptyTrash: null;
  revisions: History;
  restore: Result<Note>;
};
type Key = keyof Responses;
const teams = '/api/v1/teams';
const team = teams + '/:teamId';
const notes = team + '/notes';
const note = notes + '/:noteId';

export const endpoints: Record<Key, [string, string, string]> = {
  health: ['GET', '/health', 'Check API status'],
  register: ['POST', '/api/v1/auth/register', 'Create account'],
  login: ['POST', '/api/v1/auth/login', 'Sign in'],
  me: ['GET', '/api/v1/auth/me', 'Refresh profile'],
  teams: ['GET', teams, 'Load teams'],
  createTeam: ['POST', teams, 'Create team'],
  team: ['GET', team, 'Open a team'],
  renameTeam: ['PATCH', team, 'Rename team'],
  deleteTeam: ['DELETE', team, 'Delete team as owner'],
  leaveTeam: ['DELETE', team + '/membership', 'Leave team'],
  transfer: ['POST', team + '/ownership', 'Transfer ownership'],
  invitations: ['GET', team + '/invitations', 'View pending invitations'],
  revoke: ['DELETE', team + '/invitations', 'Revoke invitation'],
  members: ['GET', team + '/members', 'View members'],
  invite: ['POST', team + '/invitations', 'Invite as owner'],
  join: ['POST', team + '/invitations/accept', 'Join team'],
  remove: ['DELETE', team + '/members/:userId', 'Remove as owner'],
  notes: ['GET', notes, 'Browse or search'],
  note: ['GET', note, 'Open a note'],
  create: ['POST', notes, 'Create a note'],
  edit: ['PATCH', note, 'Save an edit'],
  trash: ['DELETE', note, 'Move to trash'],
  emptyTrash: ['DELETE', team + '/trash', 'Empty Trash as owner'],
  revisions: ['GET', note + '/revisions', 'Open history'],
  restore: ['POST', note + '/revisions/:revision/restore', 'Restore a revision'],
};
export const keys = Object.keys(endpoints) as Key[];
export type Entry = {
  key: Key;
  path: string;
  status: number;
  ms: number;
  request: string;
  response: string;
};
type Options = {
  teamId?: string;
  noteId?: string;
  userId?: string;
  revision?: number;
  body?: object;
  query?: Record<string, string>;
};

export function inspect(value: unknown) {
  return JSON.stringify(
    value,
    (key, item) => (/password|token|authorization/i.test(key) ? '[redacted]' : item),
    2,
  );
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function client(record: (entry: Entry) => void) {
  return async function call<K extends Key>(key: K, opts: Options = {}): Promise<Responses[K]> {
    const [method, pattern] = endpoints[key];
    const path =
      pattern.replace(/:(\w+)/g, (_, field: keyof Options) => {
        const part = String(opts[field] ?? '');
        if (!part || part === '.' || part === '..') throw new Error('Enter a valid ' + field);
        return encodeURIComponent(part);
      }) + (opts.query ? '?' + new URLSearchParams(opts.query) : '');
    const headers: Record<string, string> = {};
    const token = sessionStorage.getItem('folio-session');
    if (token && !['health', 'register', 'login'].includes(key))
      headers.Authorization = 'Bearer ' + token;
    if (opts.body) headers['Content-Type'] = 'application/json';
    const start = performance.now();
    let status = 0;
    let payload;
    try {
      const response = await fetch(path, {
        method,
        headers,
        body: JSON.stringify(opts.body),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      status = response.status;
      payload = status === 204 ? null : await response.json();
    } catch {
      throw new Error('Could not read an API response. Check the server and try again.');
    } finally {
      record({
        key,
        path,
        status,
        ms: Math.round(performance.now() - start),
        request: inspect({ headers, body: opts.body }),
        response:
          payload === undefined
            ? 'No JSON response'
            : payload === null
              ? 'No content'
              : inspect(payload),
      });
    }
    if (status >= 400) {
      const error = payload?.error;
      const details = error?.details
        ?.map(
          (field: { path: string; message: string }) =>
            (field.path === '$' ? '' : field.path + ' · ') + field.message,
        )
        .join(' ');
      throw new ApiError(error?.code, details || error?.message || 'Request failed');
    }
    return payload;
  };
}
export type Call = ReturnType<typeof client>;
