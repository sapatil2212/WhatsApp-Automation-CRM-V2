import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import crypto from 'crypto'
import { cookies, headers } from 'next/headers'
import { prisma } from './prisma'
import {
  createUserSession,
  extendSession,
  getSessionState,
  isSessionUsable,
  revokeAllSessionsForUser,
  revokeUserSessions,
} from './auth-sessions'
import { isSessionRevokedLocally } from './session-revocations'
import { clientInfoFromHeaders, type ClientInfo } from './user-agent'

function getSecret(name: string, fallbackDev: string): string {
  const secret = process.env[name]
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(`[Security] Critical environment variable ${name} is missing in production.`)
    }
    return fallbackDev
  }
  return secret
}

const JWT_SECRET = getSecret('JWT_SECRET', 'dev_jwt_access_secret_key_change_me')
const JWT_REFRESH_SECRET = getSecret('JWT_REFRESH_SECRET', 'dev_jwt_refresh_secret_key_change_me')
const SUPER_ADMIN_SECRET = getSecret('SUPER_ADMIN_SECRET', 'dev_super_admin_jwt_secret_key_change_me')

export interface TokenPayload {
  userId: string
  email: string
  role: string
  /** Sign-in session id (`UserSession.id`). Absent on tokens issued before sessions were tracked. */
  sid?: string
}

/** Only the identity claims, so a decoded payload's iat/exp/jti never leak into a new token. */
function claims(payload: TokenPayload): TokenPayload {
  return {
    userId: payload.userId,
    email: payload.email,
    role: payload.role,
    ...(payload.sid ? { sid: payload.sid } : {}),
  }
}

export interface SuperAdminTokenPayload {
  email: string
  role: 'super_admin'
}

/**
 * Hash password using bcrypt
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(10)
  return bcrypt.hash(password, salt)
}

/**
 * Verify password against hash
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash)
}

/**
 * Generate Access Token (short-lived: 15 minutes)
 */
export function generateAccessToken(payload: TokenPayload): string {
  return jwt.sign(claims(payload), JWT_SECRET, { expiresIn: '15m' })
}

/**
 * Generate Refresh Token (long-lived: 7 days)
 */
export function generateRefreshToken(payload: TokenPayload): string {
  return jwt.sign({ ...claims(payload), jti: crypto.randomUUID() }, JWT_REFRESH_SECRET, { expiresIn: '7d' })
}

/**
 * Generate Super Admin Token (8 hours)
 */
export function generateSuperAdminToken(email: string): string {
  return jwt.sign({ email, role: 'super_admin' }, SUPER_ADMIN_SECRET, { expiresIn: '8h' })
}

/**
 * Verify Super Admin Token
 */
export function verifySuperAdminToken(token: string): SuperAdminTokenPayload | null {
  try {
    const payload = jwt.verify(token, SUPER_ADMIN_SECRET) as any
    if (payload && payload.role === 'super_admin' && payload.email) {
      return payload as SuperAdminTokenPayload
    }
    return null
  } catch {
    return null
  }
}

/**
 * Verify Access Token.
 *
 * Also refuses a token whose session this process has revoked. That check is
 * in-memory only; the kernel's `resolvePrincipal` checks the database.
 */
export function verifyAccessToken(token: string): TokenPayload | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET) as TokenPayload
    if (isSessionRevokedLocally(payload.sid)) return null
    return payload
  } catch {
    return null
  }
}

/**
 * Verify Refresh Token
 */
export function verifyRefreshToken(token: string): TokenPayload | null {
  try {
    return jwt.verify(token, JWT_REFRESH_SECRET) as TokenPayload
  } catch {
    return null
  }
}

/**
 * Set HTTPOnly cookies for Auth
 */
export async function setAuthCookies(accessToken: string, refreshToken: string) {
  const cookieStore = await cookies()
  
  // Access Token: 15 minutes
  cookieStore.set('accessToken', accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 15 * 60, // 15 mins in seconds
    path: '/'
  })

  // Refresh Token: 7 days
  cookieStore.set('refreshToken', refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60, // 7 days in seconds
    path: '/'
  })
}

/**
 * Signs a user in on this device: records a session, issues both tokens
 * carrying its id, stores the refresh token and sets the cookies.
 */
export async function startSignedInSession(
  user: { userId: string; email: string; role: string },
  client: ClientInfo | null,
): Promise<{ accessToken: string; refreshToken: string; sessionId: string | null }> {
  const sessionId = await createUserSession(user.userId, client)
  const payload: TokenPayload = { userId: user.userId, email: user.email, role: user.role, ...(sessionId ? { sid: sessionId } : {}) }

  const accessToken = generateAccessToken(payload)
  const refreshToken = generateRefreshToken(payload)

  await prisma.refreshToken.create({
    data: {
      token: refreshToken,
      userId: user.userId,
      ...(sessionId ? { sessionId } : {}),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
    },
  })

  await setAuthCookies(accessToken, refreshToken)
  return { accessToken, refreshToken, sessionId }
}

/** Client details of the current request, or null outside a request. */
async function currentClientInfo(): Promise<ClientInfo | null> {
  try {
    return clientInfoFromHeaders(await headers())
  } catch {
    return null
  }
}

/**
 * Clear HTTPOnly cookies (logout)
 */
export async function clearAuthCookies() {
  const cookieStore = await cookies()
  cookieStore.set('accessToken', '', { maxAge: 0, path: '/' })
  cookieStore.set('refreshToken', '', { maxAge: 0, path: '/' })
}

// Global in-memory cache for concurrency grace period during parallel token rotation
const globalStore = globalThis as any;
globalStore.rotatedTokens = globalStore.rotatedTokens || new Map<string, { 
  accessToken: string; 
  refreshToken: string; 
  user: TokenPayload; 
  rotatedAt: number; 
}>();

const rotatedTokens = globalStore.rotatedTokens;

type RotationResult = { accessToken: string, refreshToken: string, user: TokenPayload }

// Rotations in progress, by refresh token. Parallel requests that arrive
// with the same expired access token share one rotation instead of racing:
// racing rotations each created a session (one then orphaned) and all but
// one failed, signing those requests out.
globalStore.rotationsInFlight = globalStore.rotationsInFlight || new Map<string, Promise<RotationResult | null>>();
const rotationsInFlight: Map<string, Promise<RotationResult | null>> = globalStore.rotationsInFlight;

// Clear entries older than 1 minute to prevent memory leak
function cleanRotatedTokens() {
  const now = Date.now();
  for (const [key, value] of rotatedTokens.entries()) {
    if (now - value.rotatedAt > 60 * 1000) {
      rotatedTokens.delete(key);
    }
  }
}

/**
 * Rotate Refresh Token in DB & Cookies
 * Prevents replay attacks by invalidating the used refresh token and issuing a new one.
 */
export async function rotateRefreshToken(token: string): Promise<{ accessToken: string, refreshToken: string, user: TokenPayload } | null> {
  // 1. Verify token
  const payload = verifyRefreshToken(token)
  if (!payload) return null

  // Check memory cache for recent concurrency grace period matches
  cleanRotatedTokens();
  const cached = rotatedTokens.get(token);
  if (cached && Date.now() - cached.rotatedAt < 15 * 1000 && !isSessionRevokedLocally(cached.user.sid)) {
    // Re-set cookies for this parallel request and return the cached tokens
    await setAuthCookies(cached.accessToken, cached.refreshToken);
    return {
      accessToken: cached.accessToken,
      refreshToken: cached.refreshToken,
      user: cached.user
    };
  }

  const running = rotationsInFlight.get(token)
  if (running) {
    const shared = await running
    // The rotation set cookies on its own response; set them on this one too.
    if (shared) await setAuthCookies(shared.accessToken, shared.refreshToken)
    return shared
  }

  const rotation = rotateStoredToken(token, payload)
  rotationsInFlight.set(token, rotation)
  try {
    return await rotation
  } finally {
    rotationsInFlight.delete(token)
  }
}

async function rotateStoredToken(token: string, payload: TokenPayload): Promise<RotationResult | null> {
  // Set when this rotation starts a session, so a failure can remove it again.
  let createdSessionId: string | null = null
  try {
    // 2. Check if token exists in DB. The session link is read from the
    // signed `sid` claim, not the row, so this query also works before the
    // UserSession migration is applied.
    const existingToken = await prisma.refreshToken.findUnique({
      where: { token },
      select: {
        expiresAt: true,
        user: { select: { id: true, email: true, role: true, isVerified: true, subscriptionExpiresAt: true } },
      },
    })

    if (!existingToken) {
      if (payload.sid) {
        const session = await getSessionState(payload.sid)
        // A signed-out or revoked session's browser still holds its old
        // cookie: refuse it quietly.
        if (!session || session.revokedAt) return null
        // Otherwise a valid token that is no longer stored was used twice:
        // likely theft. End that sign-in (its token family) only.
        await revokeUserSessions(payload.userId, { sessionIds: [payload.sid] })
        return null
      }
      // Replay attack / theft check on a token issued before sessions were
      // tracked: invalidate ALL tokens for the user as a safety precaution.
      await prisma.refreshToken.deleteMany({
        where: { userId: payload.userId }
      })
      return null
    }

    // Check expiration
    if (new Date() > existingToken.expiresAt) {
      await prisma.refreshToken.delete({ where: { token } })
      return null
    }

    // Check if the super admin has blocked/suspended this user's access OR if subscription has expired
    const isSubscriptionExpired = existingToken.user.subscriptionExpiresAt && existingToken.user.subscriptionExpiresAt < new Date();
    if (!existingToken.user.isVerified || isSubscriptionExpired) {
      if (isSubscriptionExpired && existingToken.user.isVerified) {
        // Automatically mark as unverified/expired in the database
        await prisma.user.update({
          where: { id: existingToken.user.id },
          data: { isVerified: false }
        });
      }
      // Revoke all their sessions and refresh tokens — forces immediate logout
      await revokeAllSessionsForUser(existingToken.user.id)
      return null
    }

    // 3. Session: a tracked one must still be live; a token from before
    // sessions were tracked is attached to a new one now.
    let sessionId: string | null = payload.sid ?? null
    if (sessionId) {
      const session = await getSessionState(sessionId)
      if (!isSessionUsable(session, existingToken.user.id)) {
        await prisma.refreshToken.deleteMany({ where: { token } })
        return null
      }
    } else {
      sessionId = await createUserSession(existingToken.user.id, await currentClientInfo())
      createdSessionId = sessionId
    }

    // 4. User information
    const userPayload: TokenPayload = {
      userId: existingToken.user.id,
      email: existingToken.user.email,
      role: existingToken.user.role,
      ...(sessionId ? { sid: sessionId } : {}),
    }

    // 5. Generate new tokens
    const newAccessToken = generateAccessToken(userPayload)
    const newRefreshToken = generateRefreshToken(userPayload)

    // 6. Update DB (atomic transaction to swap tokens)
    await prisma.$transaction([
      prisma.refreshToken.delete({ where: { token } }),
      prisma.refreshToken.create({
        data: {
          token: newRefreshToken,
          userId: userPayload.userId,
          ...(sessionId ? { sessionId } : {}),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7 days
        }
      })
    ])
    if (sessionId) await extendSession(sessionId, userPayload.userId)

    // 7. Set new cookies
    await setAuthCookies(newAccessToken, newRefreshToken)

    // Cache this rotation result for parallel requests
    rotatedTokens.set(token, {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      user: userPayload,
      rotatedAt: Date.now()
    });

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      user: userPayload
    }
  } catch (error) {
    console.error('[rotateRefreshToken] Error:', error)
    // Do not leave a session behind that no browser holds.
    if (createdSessionId) {
      await prisma.userSession.deleteMany({ where: { id: createdSessionId, userId: payload.userId } }).catch(() => {})
    }
    return null
  }
}
