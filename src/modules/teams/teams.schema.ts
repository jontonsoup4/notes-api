import { z } from 'zod';
import { email } from '../auth/auth.schema.js';

export const teamParams = z.object({ teamId: z.uuid() });
export const memberParams = teamParams.extend({ userId: z.uuid() });
export const createTeam = z.strictObject({ name: z.string().trim().min(1).max(100) });
export const addMember = z.strictObject({ email });
