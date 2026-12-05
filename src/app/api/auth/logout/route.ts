import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { prisma } from '@/lib/prisma'
import { clearAuthCookies, verifyAccessToken, verifyRefreshToken, rotateRefreshToken } from '@/lib/auth'
import { revokeAllSessionsForUser, revokeUserSessions } from '@/lib/auth-sessions'

export async function POST(req: NextRequest) {
  try {
    let isGlobal = false
    try {
      const body = await req.json()
      if (body?.global) {
        isGlobal = true
      }
    } catch {
      // Body might be empty or invalid
    }

    const cookieStore = await cookies()
    const refreshToken = cookieStore.get('refreshToken')?.value
    const accessToken = cookieStore.get('accessToken')?.value

    if (isGlobal) {
      let payload = accessToken ? verifyAccessToken(accessToken) : null
      if (!payload && refreshToken) {
        const rotation = await rotateRefreshToken(refreshToken)
        if (rotation) {
          payload = rotation.user
        }
      }

      if (payload?.userId) {
        // End every sign-in of this user (sessions and refresh tokens)
        await revokeAllSessionsForUser(payload.userId).catch(() => {})
      }
    } else {
      // End this device's session. The refresh token's signature proves
      // which user and session it belongs to; revocation is scoped to that user.
      const session = (refreshToken ? verifyRefreshToken(refreshToken) : null) ?? (accessToken ? verifyAccessToken(accessToken) : null)
      if (session?.sid) {
        await revokeUserSessions(session.userId, { sessionIds: [session.sid] }).catch(() => {})
      }
      if (refreshToken) {
        // Remove just the current token from database
        await prisma.refreshToken.deleteMany({
          where: { token: refreshToken }
        }).catch(() => {})
      }
    }

    // Clear cookies
    await clearAuthCookies()

    return NextResponse.json({ message: 'Logged out successfully' })
  } catch (error: any) {
    console.error('[logout] Error:', error)
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 })
  }
}
