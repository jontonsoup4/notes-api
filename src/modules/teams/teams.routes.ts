import { Router } from 'express';
import { noteRouter } from '../notes/notes.routes.js';
import * as schema from './teams.schema.js';
import * as teams from './teams.service.js';

export const teamRouter = Router();

teamRouter.post('/', async (req, res) => {
  const { name } = schema.createTeam.parse(req.body);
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
  const { email } = schema.inviteMember.parse(req.body);
  const invitation = await teams.inviteMember({ teamId, userId: res.locals.user.id }, email);
  res.set('Cache-Control', 'no-store').status(201).json({ data: invitation });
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
teamRouter.use('/:teamId/notes', noteRouter);
