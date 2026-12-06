'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Eye, EyeOff, KeyRound, Loader2, Mail, ShieldCheck } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/components/healthcare/api';
import { useAuth } from '@/hooks/use-auth';

const fieldCls = 'h-8 text-[13px] md:text-[13px]';
const labelCls = 'text-[11px] font-medium text-muted-foreground';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function PasswordInput({ id, value, onChange, autoComplete, disabled }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; disabled: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} disabled={disabled} required className={`${fieldCls} pr-9`} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground">
        {show ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      </button>
    </div>
  );
}

function Section({ icon: Icon, title, description, children }: { icon: typeof Mail; title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border/70 bg-card p-4">
      <div className="mb-3 flex items-start gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4" /></span>
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

/** Mirrors passwordProblem() in doctor-self.service.ts; the server has the final say. */
function passwordHint(next: string, current: string): string | null {
  if (!next) return null;
  if (next.length < 8) return 'Use at least 8 characters.';
  if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) return 'Use both letters and numbers.';
  if (current && next === current) return 'Choose a password different from the current one.';
  return null;
}

/** Settings → Account for a doctor's own login: sign-in email and password. */
export function DoctorAccountSettings() {
  const { refreshProfile } = useAuth();
  const [email, setEmail] = useState<string | null>(null);
  const [doctorName, setDoctorName] = useState('');

  useEffect(() => {
    let live = true;
    api<{ email: string; doctor: { name: string } }>('/api/healthcare/me/account')
      .then((r) => { if (live) { setEmail(r.email); setDoctorName(r.doctor.name); } })
      .catch((e: Error) => toast.error(e.message));
    return () => { live = false; };
  }, []);

  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <EmailForm current={email} onChanged={async (next) => { setEmail(next); await refreshProfile(); }} />
      <PasswordForm />
      <p className="flex items-start gap-2 text-[12px] text-muted-foreground xl:col-span-2">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        {doctorName ? `${doctorName}, your` : 'Your'} clinic admin manages this login and is notified whenever your password or sign-in email changes. Changing either signs you out on your other devices.
      </p>
    </div>
  );
}

function EmailForm({ current, onChanged }: { current: string | null; onChanged: (email: string) => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!EMAIL_RE.test(email.trim())) return setError('Enter a valid email address.');
    setSaving(true);
    try {
      const r = await api<{ email: string }>('/api/healthcare/me/account/email', { method: 'PATCH', json: { email: email.trim(), currentPassword: password } });
      toast.success(`Sign-in email changed to ${r.email}.`);
      setEmail('');
      setPassword('');
      await onChanged(r.email);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section icon={Mail} title="Sign-in email" description={current ? `You sign in as ${current}.` : 'Loading…'}>
      <form onSubmit={submit} className="space-y-3">
        <label className="block space-y-1" htmlFor="doc-new-email">
          <span className={labelCls}>New email</span>
          <Input id="doc-new-email" type="email" autoComplete="email" maxLength={191} value={email} disabled={saving} onChange={(e) => setEmail(e.target.value)} className={fieldCls} required />
        </label>
        <label className="block space-y-1" htmlFor="doc-email-password">
          <span className={labelCls}>Current password</span>
          <PasswordInput id="doc-email-password" value={password} onChange={setPassword} autoComplete="current-password" disabled={saving} />
        </label>
        {error && <p role="alert" className="text-[12px] text-destructive">{error}</p>}
        <Button type="submit" size="sm" disabled={saving || !email || !password} className="gap-1.5">
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Mail className="size-3.5" />} Change email
        </Button>
      </form>
    </Section>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hint = passwordHint(next, current);
  const mismatch = confirm.length > 0 && next !== confirm;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (hint || mismatch) return;
    setSaving(true);
    try {
      await api('/api/healthcare/me/account/password', { method: 'PATCH', json: { currentPassword: current, newPassword: next } });
      toast.success('Password changed. Your clinic admin has been notified.');
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section icon={KeyRound} title="Password" description="At least 8 characters, with letters and numbers.">
      <form onSubmit={submit} className="space-y-3">
        <label className="block space-y-1" htmlFor="doc-current-password">
          <span className={labelCls}>Current password</span>
          <PasswordInput id="doc-current-password" value={current} onChange={setCurrent} autoComplete="current-password" disabled={saving} />
        </label>
        <label className="block space-y-1" htmlFor="doc-new-password">
          <span className={labelCls}>New password</span>
          <PasswordInput id="doc-new-password" value={next} onChange={setNext} autoComplete="new-password" disabled={saving} />
          {hint && <span className="block text-[11px] text-amber-600 dark:text-amber-400">{hint}</span>}
        </label>
        <label className="block space-y-1" htmlFor="doc-confirm-password">
          <span className={labelCls}>Confirm new password</span>
          <PasswordInput id="doc-confirm-password" value={confirm} onChange={setConfirm} autoComplete="new-password" disabled={saving} />
          {mismatch && <span className="block text-[11px] text-destructive">Passwords do not match.</span>}
        </label>
        {error && <p role="alert" className="text-[12px] text-destructive">{error}</p>}
        <Button type="submit" size="sm" disabled={saving || !current || !next || !!hint || mismatch || !confirm} className="gap-1.5">
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />} Change password
        </Button>
      </form>
    </Section>
  );
}
