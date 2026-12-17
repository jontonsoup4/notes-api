import { Router } from 'express';
import { ApiError } from '../../utils/errors.js';
import { noteRouter } from '../notes/notes.routes.js';
import { emptyTrash } from '../notes/trash.js';
import * as schema from './teams.schema.js';
import * as teams from './teams.service.js';

export const teamRouter = Router();

teamRouter.post('/', async (req, res) => {
  const { name } = schema.teamName.parse(req.body);
  res.status(201).json({ data: await teams.createTeam(res.locals.user.id, name) });
});

teamRouter.get('/', async (_req, res) => {
  res.json({ data: await teams.listTeams(res.locals.user.id) });
});

teamRouter.get('/:teamId', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  res.json({ data: await teams.getTeam({ teamId, userId: res.locals.user.id }) });
});

teamRouter.get('/:teamId/members', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  res.json({ data: await teams.listMembers({ teamId, userId: res.locals.user.id }) });
});

teamRouter.post('/:teamId/invitations', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  const { email } = schema.invitationEmail.parse(req.body);
  const invitation = await teams.inviteMember({ teamId, userId: res.locals.user.id }, email);
  res.status(201).json({ data: invitation });
});

teamRouter.post('/:teamId/invitations/accept', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  const { token } = schema.acceptInvitation.parse(req.body);
  const member = await teams.acceptInvitation(teamId, res.locals.user, token);
  res.status(201).json({ data: member });
});

teamRouter.delete('/:teamId/members/:userId', async (req, res) => {
  const { teamId, userId } = schema.memberParams.parse(req.params);
  await teams.removeMember({ teamId, userId: res.locals.user.id }, userId);
  res.sendStatus(204);
});

teamRouter.delete('/:teamId/trash', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  // Never silently broaden a filtered request to the entire team's trash.
  if (
    Object.keys(req.query).length ||
    req.headers['transfer-encoding'] ||
    Number(req.headers['content-length']) > 0
  ) {
    throw new ApiError(400, 'INVALID_REQUEST', 'Empty Trash accepts no filters or request body.');
  }
  await emptyTrash({ teamId, userId: res.locals.user.id });
  res.sendStatus(204);
});

teamRouter.patch('/:teamId', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  const { name } = schema.teamName.parse(req.body);
  res.json({ data: await teams.renameTeam({ teamId, userId: res.locals.user.id }, name) });
});

teamRouter.get('/:teamId/invitations', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  res.json({ data: await teams.listInvitations({ teamId, userId: res.locals.user.id }) });
});

teamRouter.delete('/:teamId/invitations', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  const { email } = schema.invitationEmail.parse(req.body);
  await teams.revokeInvitation({ teamId, userId: res.locals.user.id }, email);
  res.sendStatus(204);
});

teamRouter.post('/:teamId/ownership', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  const { userId } = schema.transferOwnership.parse(req.body);
  await teams.transferOwnership({ teamId, userId: res.locals.user.id }, userId);
  res.sendStatus(204);
});

teamRouter.delete('/:teamId/membership', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  await teams.leaveTeam({ teamId, userId: res.locals.user.id });
  res.sendStatus(204);
});

teamRouter.delete('/:teamId', async (req, res) => {
  const { teamId } = schema.teamParams.parse(req.params);
  const { confirmName } = schema.deleteTeam.parse(req.body);
  await teams.deleteTeam({ teamId, userId: res.locals.user.id }, confirmName);
  res.sendStatus(204);
});

teamRouter.use('/:teamId/notes', noteRouter);
