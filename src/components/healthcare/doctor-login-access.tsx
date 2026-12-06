'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Copy, KeyRound, Loader2, MailCheck, MessageCircle, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';

import { OtpInput } from '@/components/auth/otp-input';
import { Button } from '@/components/ui/button';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { api } from './api';

interface LoginStatus { available: boolean; login: { email: string; createdAt: string } | null }
interface OtpSent { sentTo: string; channel: 'template' | 'text'; expiresAt: string; resendAt: string }
interface Created { email: string; emailed: boolean; temporaryPassword?: string }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fieldCls = 'h-8 text-[13px] md:text-[13px]';
const labelCls = 'text-[11px] font-medium text-muted-foreground';

/**
 * "Login access" step of the doctor form: creates the doctor's own sign-in.
 * An OTP goes to the doctor's mobile on WhatsApp; the account is registered
 * only after the code is verified, and the credentials are emailed.
 */
export function DoctorLoginAccess({ doctorId, doctorName, defaultEmail, defaultPhone }: { doctorId: string | null; doctorName: string; defaultEmail: string; defaultPhone: string }) {
  const [status, setStatus] = useState<LoginStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [email, setEmail] = useState(defaultEmail);
  const [phone, setPhone] = useState(defaultPhone);
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<OtpSent | null>(null);
  const [busy, setBusy] = useState<'send' | 'verify' | 'remove' | null>(null);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (!doctorId) return;
    try {
      setStatus(await api<LoginStatus>(`/api/healthcare/doctors/${doctorId}/login`));
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [doctorId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Ticks the resend countdown while a code is out.
  useEffect(() => {
    if (!sent) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [sent]);

  if (!doctorId) {
    return (
      <Notice icon={KeyRound} title="Add the doctor first">
        Save this doctor, then open <b>Edit → Login access</b> to give {doctorName || 'them'} their own sign-in.
      </Notice>
    );
  }
  if (loadError) {
    return (
      <Notice icon={ShieldAlert} tone="warn" title="Could not load login access">
        {loadError} <button type="button" className="font-medium text-primary hover:underline" onClick={() => void load()}>Retry</button>
      </Notice>
    );
  }
  if (!status) return <div className="h-40 animate-pulse rounded-lg bg-muted/60" />;
  if (!status.available) {
    return (
      <Notice icon={ShieldAlert} tone="warn" title="Doctor logins are not switched on yet">
        This needs a one-time database update. Ask your developer to apply the latest migration, then come back here.
      </Notice>
    );
  }

  const validate = (): boolean => {
    if (!EMAIL_RE.test(email.trim())) {
      setError({ field: 'email', message: 'Enter a valid email address.' });
      return false;
    }
    if (phone.replace(/\D/g, '').length < 10) {
      setError({ field: 'phone', message: 'Enter the mobile number with country code, e.g. +91 98765 43210.' });
      return false;
    }
    return true;
  };

  const sendOtp = async () => {
    setError(null);
    if (!validate()) return;
    setBusy('send');
    try {
      const r = await api<OtpSent>(`/api/healthcare/doctors/${doctorId}/login/otp`, { method: 'POST', json: { email: email.trim(), phone: phone.trim() } });
      setSent(r);
      setCode('');
      setNow(Date.now());
      toast.success(`OTP sent to ${r.sentTo} on WhatsApp.`);
    } catch (e) {
      setError({ message: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const verify = async () => {
    setError(null);
    if (!/^\d{6}$/.test(code)) return setError({ field: 'code', message: 'Enter the 6-digit code.' });
    setBusy('verify');
    try {
      const r = await api<Created>(`/api/healthcare/doctors/${doctorId}/login`, { method: 'POST', json: { email: email.trim(), phone: phone.trim(), code } });
      setCreated(r);
      setSent(null);
      toast.success(r.emailed ? `Login created. Credentials emailed to ${r.email}.` : 'Login created. The email could not be sent; share the password below.');
      await load();
    } catch (e) {
      setError({ field: 'code', message: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    try {
      await api(`/api/healthcare/doctors/${doctorId}/login`, { method: 'DELETE' });
      toast.success('Login removed. The doctor has been signed out.');
      setCreated(null);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (status.login) {
    return (
      <div className="space-y-3">
        {created && <CreatedPanel created={created} />}
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"><ShieldCheck className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold">Login active</p>
            <p className="truncate text-[12px] text-muted-foreground">{status.login.email} · created {new Date(status.login.createdAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</p>
          </div>
          <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs text-destructive hover:text-destructive" disabled={busy === 'remove'} onClick={() => setConfirmRemove(true)}>
            {busy === 'remove' ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />} Remove login
          </Button>
        </div>
        <ul className="space-y-1 text-[12px] text-muted-foreground">
          <li>• The doctor signs in on the normal login page and sees only their own appointments, consultations, live queue and patients.</li>
          <li>• They can add their own prescription signature and change their email and password. You are notified of every password change.</li>
        </ul>
        <ConfirmationDialog
          isOpen={confirmRemove}
          onOpenChange={setConfirmRemove}
          title={`Remove ${doctorName}'s login?`}
          description="Their account is deleted and every device they are signed in on is signed out at once."
          notes={['Their appointments, consultations and prescriptions are kept.', 'You can create a new login later.']}
          confirmText="Remove login"
          variant="destructive"
          onConfirm={async () => { setConfirmRemove(false); await remove(); }}
        />
      </div>
    );
  }

  const resendIn = sent ? Math.max(0, Math.ceil((new Date(sent.resendAt).getTime() - now) / 1000)) : 0;
  const expired = sent ? new Date(sent.expiresAt).getTime() <= now : false;

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[13px] font-semibold">Create login credentials</p>
        <p className="text-[11px] text-muted-foreground">An OTP is sent to the doctor&apos;s mobile on WhatsApp. The account is registered only after the code is verified, and the login details are emailed to the doctor.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block min-w-0 space-y-1" htmlFor="login-email">
          <span className={labelCls}>Login email *</span>
          <Input id="login-email" type="email" maxLength={191} value={email} disabled={!!sent || busy !== null} aria-invalid={error?.field === 'email'} placeholder="doctor@clinic.com" className={fieldCls} onChange={(e) => { setEmail(e.target.value); setError(null); }} />
          {error?.field === 'email' && <span className="block text-[11px] text-destructive">{error.message}</span>}
        </label>
        <label className="block min-w-0 space-y-1" htmlFor="login-phone">
          <span className={labelCls}>Mobile number (WhatsApp) *</span>
          <Input id="login-phone" inputMode="tel" maxLength={32} value={phone} disabled={!!sent || busy !== null} aria-invalid={error?.field === 'phone'} placeholder="+91 98765 43210" className={fieldCls} onChange={(e) => { setPhone(e.target.value); setError(null); }} />
          {error?.field === 'phone' && <span className="block text-[11px] text-destructive">{error.message}</span>}
        </label>
      </div>

      {!sent ? (
        <div className="space-y-2">
          {error && !error.field && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{error.message}</p>}
          <Button size="sm" className="gap-1.5" disabled={busy !== null} onClick={sendOtp}>
            {busy === 'send' ? <Loader2 className="size-3.5 animate-spin" /> : <MessageCircle className="size-3.5" />} Send OTP on WhatsApp
          </Button>
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-border/70 bg-muted/30 p-3">
          <p className="text-[12px]">Code sent to <b>{sent.sentTo}</b> on WhatsApp. Ask {doctorName || 'the doctor'} to read it out, then enter it here.</p>
          {sent.channel === 'text' && (
            <p className="rounded-md bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
              Sent as a normal WhatsApp message, which arrives only if the doctor messaged the clinic&apos;s WhatsApp number in the last 24 hours. If it does not arrive, ask them to send &quot;Hi&quot; to the clinic number and resend. An approved Authentication template (Templates) delivers it at any time.
            </p>
          )}
          <div className="space-y-1">
            <span className={labelCls}>6-digit code</span>
            <OtpInput value={code} onChange={(v) => { setCode(v.replace(/\D/g, '')); setError(null); }} disabled={busy === 'verify' || expired} autoFocus />
            {expired && <span className="block text-[11px] text-destructive">This code has expired. Send a new one.</span>}
            {error && <span role="alert" className="block text-[11px] text-destructive">{error.message}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="gap-1.5" disabled={busy !== null || code.length !== 6 || expired} onClick={verify}>
              {busy === 'verify' ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />} Verify &amp; create login
            </Button>
            <Button size="sm" variant="outline" disabled={busy !== null || resendIn > 0} onClick={sendOtp} className="text-xs">
              {resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend OTP'}
            </Button>
            <button type="button" disabled={busy !== null} onClick={() => { setSent(null); setCode(''); setError(null); }} className="text-[12px] font-medium text-primary hover:underline disabled:opacity-50">Change details</button>
          </div>
        </div>
      )}
    </div>
  );
}

function CreatedPanel({ created }: { created: Created }) {
  if (created.emailed) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-[12px]">
        <MailCheck className="mt-0.5 size-4 shrink-0 text-primary" />
        <p>Login details were emailed to <b>{created.email}</b>. The doctor should change the temporary password after signing in.</p>
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-[12px]">
      <p className="font-medium text-amber-800 dark:text-amber-300">The credentials email could not be sent. Share these details with the doctor privately; they are shown only once.</p>
      <div className="flex flex-wrap items-center gap-2 font-mono text-[12px]">
        <span>{created.email}</span>
        <span className="rounded bg-background px-1.5 py-0.5">{created.temporaryPassword}</span>
        <Button size="sm" variant="outline" className="h-6 gap-1 px-2 text-[11px]" onClick={() => { void navigator.clipboard.writeText(created.temporaryPassword ?? ''); toast.success('Password copied.'); }}><Copy className="size-3" /> Copy</Button>
      </div>
    </div>
  );
}

function Notice({ icon: Icon, title, children, tone = 'info' }: { icon: typeof KeyRound; title: string; children: React.ReactNode; tone?: 'info' | 'warn' }) {
  return (
    <div className={cn('flex items-start gap-3 rounded-lg border p-3', tone === 'warn' ? 'border-amber-500/40 bg-amber-500/10' : 'border-dashed border-border')}>
      <Icon className={cn('mt-0.5 size-4 shrink-0', tone === 'warn' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground')} />
      <div className="min-w-0">
        <p className="text-[13px] font-medium">{title}</p>
        <p className="text-[12px] text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}
