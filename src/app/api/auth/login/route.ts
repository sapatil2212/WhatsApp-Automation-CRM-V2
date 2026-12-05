import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { verifyPassword, startSignedInSession } from '@/lib/auth'
import { pruneUserSessions } from '@/lib/auth-sessions'
import { clientInfoFromHeaders } from '@/lib/user-agent'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for') || 'anonymous'
    const loginLimit = checkRateLimit(`login:${ip}`, { limit: 15, windowMs: 60_000 })
    if (!loginLimit.success) {
      return rateLimitResponse(loginLimit)
    }

    const { email, password } = await req.json()

    if (!email || !password) {
      return NextResponse.json({ error: !email ? 'Enter your email.' : 'Enter your password.', field: !email ? 'email' : 'password' }, { status: 400 })
    }

    // 1. Fetch user with profile
    const user = await prisma.user.findUnique({
      where: { email },
      include: { profile: true }
    })

    if (!user) {
      return NextResponse.json({ error: 'Invalid email or password', message: 'Incorrect email or password.', field: 'password' }, { status: 401 })
    }

    // 2. Verify password
    const isPasswordValid = await verifyPassword(password, user.passwordHash)
    if (!isPasswordValid) {
      return NextResponse.json({ error: 'Invalid email or password', message: 'Incorrect email or password.', field: 'password' }, { status: 401 })
    }

    // 3. Check subscription and verification status
    if (!user.isVerified) {
      if (user.subscriptionExpiresAt && user.subscriptionExpiresAt < new Date()) {
        return NextResponse.json(
          // Password is already verified here, so it is safe to tell the user
          // which plan to renew (the login page builds the renewal message).
          { error: 'subscription_expired', message: 'Your subscription has ended. Please renew to continue.', plan: user.selectedPlan ?? null, name: user.profile?.fullName ?? null },
          { status: 403 }
        )
      }

      if (!user.isEmailVerified) {
        return NextResponse.json(
          { error: 'email_unverified', message: 'Please verify your email address first.' },
          { status: 403 }
        )
      }

      return NextResponse.json(
        { error: 'pending_approval', message: 'Your account is pending approval or has been suspended. Please contact your administrator.' },
        { status: 403 }
      )
    }

    // 4. Start a new sign-in session on this device. Other devices stay
    // signed in; the user can end them under Settings → Active sessions.
    await pruneUserSessions(user.id)
    await startSignedInSession(
      { userId: user.id, email: user.email, role: user.role },
      clientInfoFromHeaders(req.headers)
    )

    return NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        profile: user.profile ? {
          id: user.profile.id,
          fullName: user.profile.fullName,
          tenantId: user.profile.tenantId,
          businessName: user.profile.businessName,
          businessType: user.profile.businessType,
          phoneNumber: (user.profile as any).phoneNumber
        } : null
      }
    })

  } catch (error: any) {
    console.error('[login] Error:', error)
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 })
  }
}
