import { userSessionController } from '@/server/controllers/user-session.controller';

export const DELETE = userSessionController.revoke;
