import { Server as SocketIOServer } from 'socket.io'

import { queueDisplayRoom } from '@/lib/healthcare/queue-display-key'

/**
 * Doctors' own logins join `clinical:<tenantId>` instead of the tenant room
 * (see server.js), so they never receive inbox messages or the admin's
 * notifications. Only these events, which carry no patient data, reach them.
 */
export const CLINICAL_EVENTS: ReadonlySet<string> = new Set(['appointments:changed'])
export const clinicalRoom = (tenantId: string) => `clinical:${tenantId}`

type GlobalWithIO = typeof globalThis & {
  io?: SocketIOServer
}

/**
 * Trigger a realtime event to a specific tenant room.
 * Safely checks if the Socket.io server is initialized (e.g. in dev server environment).
 */
export function triggerRealtimeEvent(tenantId: string, event: string, data: any) {
  const g = global as unknown as GlobalWithIO
  if (g.io) {
    g.io.to(tenantId).emit(event, data)
    if (CLINICAL_EVENTS.has(event)) g.io.to(clinicalRoom(tenantId)).emit(event, data)
    // Waiting-room queue screens get a bare "changed" ping (no patient data).
    if (event === 'appointments:changed') g.io.to(queueDisplayRoom(tenantId)).emit('queue:changed', { at: new Date().toISOString() })
    console.log(`[Realtime] Emitted event "${event}" to tenant room "${tenantId}"`)
  } else {
    console.warn(`[Realtime] Socket.io server not initialized. Event "${event}" dropped.`)
  }
}
