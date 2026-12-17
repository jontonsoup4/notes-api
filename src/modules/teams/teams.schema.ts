import { z } from 'zod';
import { plainText } from '../../utils/text.js';
import { email } from '../auth/auth.schema.js';

export const teamParams = z.object({ teamId: z.uuid() });
export const memberParams = teamParams.extend({ userId: z.uuid() });
export const teamName = z.strictObject({ name: plainText.trim().min(1).max(100) });
export const invitationEmail = z.strictObject({ email });
export const acceptInvitation = z.strictObject({
  token: z
    .string()
    .regex(/^[a-f0-9]{64}$/, 'Provide the 64-character hexadecimal invitation token.'),
});

export const transferOwnership = z.strictObject({ userId: z.uuid() });
export const deleteTeam = z.strictObject({ confirmName: plainText.min(1).max(100) });
