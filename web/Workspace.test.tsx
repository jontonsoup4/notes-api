// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { browserClient } from '../tests/browser-client';
import { api, member, team } from '../tests/fixtures';
import { Workspace } from './Workspace';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
});

test('recovering a note trashed by a teammate keeps the local draft for review', async () => {
  const group = await team();
  const author = await member(group.id);
  const { call, session, entries } = await browserClient();
  session.token = author.token;
  const { data: note } = await call('create', {
    teamId: group.id,
    body: { title: 'Plan', content: 'Original' },
  });
  const url = group.notes + '/' + note.id;
  const bearer = { type: 'bearer' } as const;
  // jsdom does not implement native modal dialogs.
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  vi.stubGlobal('confirm', () => true);
  function Editor() {
    const [dirty, setDirty] = useState(false);
    const [busy, setBusy] = useState(false);
    return (
      <Workspace
        user={author}
        call={call}
        dirty={dirty}
        setDirty={setDirty}
        busy={busy}
        error=""
        clearError={() => {}}
        run={(action) => {
          setBusy(true);
          void action().finally(() => setBusy(false));
        }}
      />
    );
  }
  render(<Editor />);
  const content = await screen.findByDisplayValue('Original');
  const title = screen.getByLabelText('Note title');
  fireEvent.change(title, { target: { value: 'Draft title' } });
  fireEvent.change(content, { target: { value: 'My draft' } });
  await api
    .patch(url)
    .auth(group.owner.token, bearer)
    .send({ version: 1, content: 'Team edit' })
    .expect(200);
  await api
    .delete(url)
    .auth(group.owner.token, bearer)
    .query({ version: 2, trashGeneration: 1 })
    .expect(204);

  fireEvent.click(screen.getByRole('button', { name: 'History' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Recover latest version' }));
  const keep = await screen.findByRole('button', { name: 'Keep draft for review' });
  await waitFor(() => expect(keep.matches(':enabled')).toBe(true));
  expect(screen.getByDisplayValue('Draft title')).toBe(title);
  expect(screen.getByDisplayValue('My draft')).toBe(content);
  expect(screen.getByText('Unsaved changes')).toBeTruthy();
  expect(screen.getByText(/Team edit/, { selector: 'pre' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save' }).matches(':disabled')).toBe(true);
  expect(entries.some((entry) => entry.key === 'edit')).toBe(false);
  fireEvent.click(keep);
  fireEvent.change(content, { target: { value: 'My draft and team edit' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText('Saved');
  await waitFor(() => expect(title.matches(':enabled')).toBe(true));
  const saved = await api.get(url).auth(author.token, bearer).expect(200);
  expect(saved.body.data).toMatchObject({
    title: 'Draft title',
    content: 'My draft and team edit',
    version: 3,
    trashGeneration: 3,
  });
});
