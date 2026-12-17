import { Router } from 'express';
import { teamParams } from '../teams/teams.schema.js';
import * as schema from './notes.schema.js';
import * as notes from './notes.service.js';

export const noteRouter = Router({ mergeParams: true });

noteRouter.post('/', async (req, res) => {
  const { teamId } = teamParams.parse(req.params);
  const input = schema.createNote.parse(req.body);
  const note = await notes.createNote({ teamId, userId: res.locals.user.id }, input);
  res.status(201).json({ data: note });
});

noteRouter.get('/', async (req, res) => {
  const { teamId } = teamParams.parse(req.params);
  const query = schema.noteQuery.parse(req.query);
  res.json(await notes.listNotes({ teamId, userId: res.locals.user.id }, query));
});

noteRouter.get('/:noteId', async (req, res) => {
  const { teamId, noteId } = schema.noteParams.parse(req.params);
  res.json({ data: await notes.getNote({ teamId, userId: res.locals.user.id }, noteId) });
});

noteRouter.patch('/:noteId', async (req, res) => {
  const { teamId, noteId } = schema.noteParams.parse(req.params);
  const patch = schema.editNote.parse(req.body);
  const note = await notes.editNote({ teamId, userId: res.locals.user.id }, noteId, patch);
  res.json({ data: note });
});

noteRouter.delete('/:noteId', async (req, res) => {
  const { teamId, noteId } = schema.noteParams.parse(req.params);
  const { version } = schema.deleteQuery.parse(req.query);
  await notes.deleteNote({ teamId, userId: res.locals.user.id }, noteId, version);
  res.sendStatus(204);
});
