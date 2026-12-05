import { userSessionController } from '@/server/controllers/user-session.controller';

export const GET = userSessionController.list;
export const DELETE = userSessionController.revokeOthers;
