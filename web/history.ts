import { ApiError, type Call, type History } from './api.js';

type NoteIds = { teamId: string; noteId: string };

export function loadHistory(call: Call, ids: NoteIds, page = 1) {
  return call('revisions', { ...ids, query: { page: String(page), limit: '5' } });
}

export async function restoreFromHistory(
  call: Call,
  ids: NoteIds,
  history: History,
  revision: number,
  confirm: (message: string) => boolean,
) {
  const version = history.currentVersion;
  const message = history.current.deletedAt
    ? `Recover the latest saved version (v${version}) from trash? Any unsaved draft will stay open for review.`
    : `Restore version ${revision} over version ${version}? Any unsaved draft will be discarded.`;
  if (!confirm(message)) return;
  try {
    const { data } = await call('restore', {
      ...ids,
      revision,
      body: { version, trashGeneration: history.current.trashGeneration },
    });
    return { kind: 'restored', note: data } as const;
  } catch (err) {
    // The source revision may have expired while the dialog was open.
    if (!(err instanceof ApiError) || !['VERSION_CONFLICT', 'NOT_FOUND'].includes(err.code))
      throw err;
    // Refresh only. A newer version needs a separate review and confirmation.
    return { kind: 'changed', history: await loadHistory(call, ids) } as const;
  }
}
