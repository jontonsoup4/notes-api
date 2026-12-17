// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { browserClient } from '../tests/browser-client';
import { api, member, team } from '../tests/fixtures';
import { Workspace } from './Workspace';
import type { Call, User } from './api';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
});

function renderWorkspace(author: User, call: Call) {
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
}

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
  renderWorkspace(author, call);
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

async function click(name: string | RegExp) {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect(button.matches(':enabled')).toBe(true));
  fireEvent.click(button);
}

test('owners can rename, invite, revoke and transfer without losing a draft, then leave as a member', async () => {
  const group = await team();
  const next = await member(group.id);
  const { call, session, entries } = await browserClient();
  session.token = group.owner.token;
  renderWorkspace(group.owner, call);
  await click('New note');
  const content = screen.getByLabelText('Note content');
  fireEvent.change(content, { target: { value: 'Unsaved text' } });
  await click(/Manage team/);
  await click('Settings');
  fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Renamed' } });
  await click('Rename team');
  await screen.findByText('Team name updated.');
  expect(screen.getByRole('option', { name: 'Renamed' })).toBeTruthy();
  await click('Invitations');
  const recipient = 'guest@example.com';
  const email = screen.getByLabelText('Teammate email');
  await waitFor(() => expect(email.matches(':enabled')).toBe(true));
  fireEvent.change(email, { target: { value: recipient } });
  await click('Create invitation');
  const token = await screen.findByDisplayValue(/^[a-f0-9]{64}$/);
  const first = (token as HTMLInputElement).value;
  await click('Reissue');
  await waitFor(() => expect(screen.queryByDisplayValue(first)).toBeNull());
  await click('Revoke');
  await screen.findByText('No pending invitations.');
  expect(screen.queryByDisplayValue(/^[a-f0-9]{64}$/)).toBeNull();
  await click('Settings');
  fireEvent.change(screen.getByLabelText('New owner'), { target: { value: next.id } });
  const confirm = vi.fn(() => true).mockReturnValueOnce(false);
  vi.stubGlobal('confirm', confirm);
  await click('Transfer ownership');
  expect(entries.some((entry) => entry.key === 'transfer')).toBe(false);
  await click('Transfer ownership');
  await screen.findByText(next.email + ' is now the owner.');
  expect(screen.queryByRole('button', { name: 'Invitations' })).toBeNull();
  await click('Close');
  expect(screen.getByDisplayValue('Unsaved text')).toBe(content);
  await click(/Manage team/);
  await click('Settings');
  expect(screen.queryByText('Delete team')).toBeNull();
  confirm.mockReturnValueOnce(true).mockReturnValueOnce(false);
  await click('Leave team');
  expect(entries.some((entry) => entry.key === 'leaveTeam')).toBe(false);
  await click('Leave team');
  await screen.findByRole('heading', { name: 'Choose a team' });
  expect(screen.queryByDisplayValue('Unsaved text')).toBeNull();
});

test('deleting a team requires its name and opens the next available team', async () => {
  const group = await team();
  const { call, session } = await browserClient();
  session.token = group.owner.token;
  const backup = await call('createTeam', { body: { name: 'Support' } });
  renderWorkspace(group.owner, call);
  await click(/Manage team/);
  await click('Settings');
  fireEvent.click(screen.getByText('Delete team'));
  const button = screen.getByRole('button', { name: 'Permanently delete team' });
  const confirmation = screen.getByLabelText(/Type Design to confirm/);
  fireEvent.change(confirmation, { target: { value: 'Support' } });
  expect(button.matches(':disabled')).toBe(true);
  fireEvent.change(confirmation, { target: { value: 'Design' } });
  await click('Permanently delete team');
  await screen.findByRole('heading', { name: 'No notes selected' });
  expect((screen.getByRole('combobox', { name: 'Team' }) as HTMLSelectElement).value).toBe(
    backup.data.id,
  );
  expect(screen.queryByRole('option', { name: 'Design' })).toBeNull();
});
