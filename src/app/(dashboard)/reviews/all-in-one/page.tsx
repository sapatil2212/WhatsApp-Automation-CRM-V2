'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import { AlertTriangle, CalendarCheck, CheckCircle2, ChevronRight, Copy, Download, ExternalLink, ImageIcon, Loader2, Plus, Printer, Share2, Star, Trash2, Users } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Switch } from '@/components/ui/switch';
import { BusinessPicker, Card, copyText, Empty, ErrorPanel, Field, Modal, PageHead, Pill, Skeleton, SmallInput, useApi, type ReviewBusiness } from '@/components/reviews/shared';
import { GoogleLogo, SocialLogo } from '@/components/reviews/social-logo';
import { api } from '@/lib/campaigns/api';
import { cn } from '@/lib/utils';

interface AllInOneQr {
  id: string;
  label: string;
  token: string;
  url: string;
  showBooking: boolean;
  showReview: boolean;
  showSocial: boolean;
  fgColor: string;
  bgColor: string;
  includeLogo: boolean;
  scans: number;
  lastScanAt: string | null;
  createdAt: string;
  business: { id: string; name: string; active: boolean };
  socialCount: number;
  missing: Array<'booking' | 'review' | 'social'>;
}

interface Options {
  booking: { name: string; url: string } | null;
}

const MISSING_TEXT: Record<AllInOneQr['missing'][number], string> = {
  booking: 'Booking page not set up',
  review: 'No Google review link',
  social: 'No social links',
};

const HEX = /^#[0-9a-fA-F]{6}$/;

/** QR colour pairs that always scan well: dark code on a light background. */
const PRESETS: Array<{ fg: string; bg: string; name: string }> = [
  { fg: '#0f172a', bg: '#ffffff', name: 'Classic' },
  { fg: '#047857', bg: '#ffffff', name: 'Emerald' },
  { fg: '#1d4ed8', bg: '#ffffff', name: 'Blue' },
  { fg: '#6d28d9', bg: '#ffffff', name: 'Violet' },
  { fg: '#9f1239', bg: '#fff7ed', name: 'Rose' },
  { fg: '#7c2d12', bg: '#fef3c7', name: 'Amber' },
];

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** How well a phone camera will read the code: contrast first, then dark-on-light. */
function scanQuality(fg: string, bg: string): { ok: boolean; text: string } {
  const [lf, lb] = [luminance(fg), luminance(bg)];
  const ratio = (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05);
  if (ratio < 3) return { ok: false, text: 'Low contrast. Some phones may not scan it.' };
  if (lf > lb) return { ok: false, text: 'Light code on a dark background. Some scanners struggle with this.' };
  return { ok: true, text: 'Good contrast. Scans on every phone.' };
}

function FormSection({ step, title, hint, children }: { step: number; title: string; hint: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-start gap-2.5">
        <span className="mt-px grid size-5 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">{step}</span>
        <div>
          <h3 className="text-[13px] font-semibold leading-5">{title}</h3>
          <p className="text-[11px] text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="pl-[30px]">{children}</div>
    </section>
  );
}

function SectionRow({ checked, onChange, icon, title, note, problem }: { checked: boolean; onChange: (v: boolean) => void; icon: ReactNode; title: string; note: ReactNode; problem?: ReactNode }) {
  return (
    <div className={cn('flex items-start gap-3 rounded-lg border p-2.5 transition-colors', checked ? 'border-primary/40 bg-primary/5' : 'border-border/70')}>
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', checked ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium leading-5">{title}</p>
        <p className="text-[11px] text-muted-foreground">{note}</p>
        {checked && problem && <p className="mt-1 flex items-start gap-1 text-[11px] text-amber-700 dark:text-amber-400"><AlertTriangle className="mt-px size-3 shrink-0" /><span>{problem}</span></p>}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={title} className="mt-1.5 data-[unchecked]:bg-muted-foreground/30" />
    </div>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  // Keep the text box in step when the colour changes elsewhere (picker or preset).
  if (value !== shown) {
    setShown(value);
    setDraft(value);
  }
  return (
    <Field label={label}>
      <span className="flex h-8 items-center gap-2 rounded-md border border-input bg-background pl-1 pr-2 focus-within:ring-2 focus-within:ring-ring/40">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${label} picker`} className="size-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" />
        <input
          value={draft}
          onChange={(e) => {
            const v = e.target.value.trim();
            setDraft(v);
            const hex = v.startsWith('#') ? v : `#${v}`;
            if (HEX.test(hex)) onChange(hex.toLowerCase());
          }}
          onBlur={() => setDraft(value)}
          maxLength={7}
          spellCheck={false}
          aria-label={`${label} hex`}
          className="min-w-0 flex-1 bg-transparent font-mono text-[12px] uppercase outline-none"
        />
      </span>
    </Field>
  );
}

/** Live QR made in the browser with the chosen colours; the real link is created on save. */
function QrPreview({ fg, bg, logoUrl }: { fg: string; bg: string; logoUrl: string | null }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toString(`${window.location.origin}/qr/preview-code`, { type: 'svg', errorCorrectionLevel: 'H', margin: 2, color: { dark: fg, light: bg } })
      .then((svg) => { if (live) setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`); })
      .catch(() => { if (live) setSrc(null); });
    return () => { live = false; };
  }, [fg, bg]);
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[200px] overflow-hidden rounded-xl border shadow-sm" style={{ background: bg }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="QR code preview" className="size-full" /> : <div className="size-full animate-pulse bg-muted" />}
      {logoUrl && (
        <span className="absolute left-1/2 top-1/2 grid size-[24%] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-md p-0.5" style={{ background: bg }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoUrl} alt="" className="size-full object-contain" />
        </span>
      )}
    </div>
  );
}

/** Small mock of /qr/<token> so the owner sees what customers get before printing. */
function PagePreview({ biz, booking, review, social }: { biz: ReviewBusiness | null; booking: boolean; review: boolean; social: boolean }) {
  const name = biz?.name ?? 'Your business';
  const links = biz?.socialLinks ?? [];
  const nothing = !booking && !review && !social;
  return (
    <div className="rounded-2xl border bg-slate-50 p-3 text-slate-900 shadow-sm">
      <div className="flex items-center gap-2">
        {biz?.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={biz.logoUrl} alt="" className="size-8 rounded-lg border border-slate-200 bg-white object-contain p-0.5" />
        ) : (
          <span className="grid size-8 place-items-center rounded-lg bg-emerald-600 text-[13px] font-bold text-white">{name.trim().charAt(0).toUpperCase() || '•'}</span>
        )}
        <p className="min-w-0 truncate text-[12px] font-semibold">{name}</p>
      </div>
      <div className="mt-2.5 space-y-1.5">
        {booking && (
          <div className="flex items-center gap-2 rounded-lg bg-emerald-600 px-2 py-1.5 text-white">
            <CalendarCheck className="size-3.5 shrink-0" />
            <span className="flex-1 text-[11px] font-medium">Book an appointment</span>
            <ChevronRight className="size-3 shrink-0" />
          </div>
        )}
        {review && (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-1.5">
            <GoogleLogo size="sm" />
            <span className="flex-1 text-[11px] font-medium">Leave a Google review</span>
            <ChevronRight className="size-3 shrink-0 text-slate-400" />
          </div>
        )}
        {social && (
          <div className="rounded-lg border border-slate-200 bg-white px-2 py-1.5">
            <p className="text-[11px] font-medium">Follow us</p>
            {links.length ? (
              <div className="mt-1 flex flex-wrap gap-1">{links.slice(0, 8).map((l) => <SocialLogo key={`${l.platform}-${l.url}`} platform={l.platform} size="sm" />)}</div>
            ) : (
              <p className="text-[10px] text-slate-500">Your social links appear here</p>
            )}
          </div>
        )}
        {nothing && <p className="rounded-lg border border-dashed border-slate-300 px-2 py-3 text-center text-[11px] text-slate-500">Turn on at least one section</p>}
      </div>
    </div>
  );
}

function AllInOneForm({ onClose, onSaved, defaultBusinessId, options }: { onClose: () => void; onSaved: () => void; defaultBusinessId: string; options: Options | null }) {
  const businesses = useApi<ReviewBusiness[]>('/api/reviews/businesses');
  const [businessId, setBusinessId] = useState(defaultBusinessId);
  const [label, setLabel] = useState('');
  const [showBooking, setBooking] = useState(true);
  const [showReview, setReview] = useState(true);
  const [showSocial, setSocial] = useState(true);
  const [fgColor, setFg] = useState('#0f172a');
  const [bgColor, setBg] = useState('#ffffff');
  const [includeLogo, setLogo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const biz = (businesses.data ?? []).find((b) => b.id === businessId) ?? null;
  const socialCount = biz?.socialLinks?.length ?? 0;
  const editLink = <Link href="/reviews/businesses" className="font-medium underline underline-offset-2">Add it under Businesses</Link>;
  const reviewProblem = biz && !biz.googleReviewUrl ? <>No Google review link on this business. {editLink}</> : null;
  const socialProblem = biz && !socialCount ? <>No social media links on this business. {editLink}</> : null;
  const bookingProblem = options && !options.booking ? <>Your booking page isn&apos;t ready yet. Finish Business Setup first.</> : null;
  const quality = scanQuality(fgColor, bgColor);
  const sectionsOn = [showBooking, showReview, showSocial].filter(Boolean).length;
  const logoAvailable = Boolean(biz?.logoUrl);

  const save = async () => {
    if (!businessId) return setError('Choose a business.');
    if (label.trim().length < 2) return setError('Give the QR code a name.');
    if (!sectionsOn) return setError('Turn on at least one section.');
    setBusy(true);
    setError(null);
    try {
      await api('/api/reviews/all-in-one-qr', { method: 'POST', json: { businessId, label, showBooking, showReview, showSocial, fgColor, bgColor, includeLogo: includeLogo && logoAvailable } });
      toast.success('All-in-one QR code created.');
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New all-in-one QR code"
      subtitle="One QR opens a page where customers can book, leave a Google review and follow you."
      onClose={onClose}
      busy={busy}
      wide
      className="max-w-4xl"
      footer={
        <>
          {error ? (
            <p className="min-w-0 flex-1 truncate text-xs text-destructive" role="alert" title={error}>{error}</p>
          ) : (
            <p className="text-[11px] text-muted-foreground">{sectionsOn} of 3 sections on</p>
          )}
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button size="sm" className="gap-1.5" onClick={save} disabled={busy}>{busy && <Loader2 className="size-3.5 animate-spin" />} Create QR code</Button>
          </div>
        </>
      }
    >
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_260px]">
        <div className="space-y-5">
          <FormSection step={1} title="Details" hint="Which business this QR belongs to and where you'll use it.">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Business *"><BusinessPicker value={businessId} onChange={setBusinessId} allowAll={false} className="w-full" /></Field>
              <Field label="Name *" hint="Only you see this."><SmallInput autoFocus value={label} onChange={(e) => setLabel(e.target.value)} maxLength={160} placeholder="e.g. Reception counter" /></Field>
            </div>
          </FormSection>

          <FormSection step={2} title="What the page shows" hint="Choose the buttons customers get after scanning.">
            <div className="space-y-2">
              <SectionRow
                checked={showBooking}
                onChange={setBooking}
                icon={<CalendarCheck className="size-4" />}
                title="Book an appointment"
                note={options?.booking ? <>Opens your booking page · {options.booking.name}</> : 'Opens your public booking page'}
                problem={bookingProblem}
              />
              <SectionRow checked={showReview} onChange={setReview} icon={<Star className="size-4" />} title="Leave a Google review" note="Opens your review page, which leads happy customers to Google" problem={reviewProblem} />
              <SectionRow
                checked={showSocial}
                onChange={setSocial}
                icon={<Users className="size-4" />}
                title="Social media links"
                note={socialCount ? `${socialCount} link${socialCount === 1 ? '' : 's'} from this business` : 'The social links saved on this business'}
                problem={socialProblem}
              />
            </div>
          </FormSection>

          <FormSection step={3} title="Look" hint="Dark on light scans best.">
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <ColorField label="QR colour" value={fgColor} onChange={setFg} />
                <ColorField label="Background" value={bgColor} onChange={setBg} />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] text-muted-foreground">Presets</span>
                {PRESETS.map((p) => {
                  const active = p.fg === fgColor && p.bg === bgColor;
                  return (
                    <button
                      key={p.name}
                      type="button"
                      title={p.name}
                      aria-label={`${p.name} colours`}
                      aria-pressed={active}
                      onClick={() => { setFg(p.fg); setBg(p.bg); }}
                      className={cn('grid size-7 place-items-center rounded-md border transition-shadow', active ? 'ring-2 ring-primary ring-offset-1 ring-offset-background' : 'hover:shadow-sm')}
                      style={{ background: p.bg }}
                    >
                      <span className="size-3.5 rounded-sm" style={{ background: p.fg }} />
                    </button>
                  );
                })}
              </div>
              <div className={cn('flex items-center gap-3 rounded-lg border p-2.5', !logoAvailable && 'opacity-70')}>
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><ImageIcon className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium leading-5">Logo in the centre</p>
                  <p className="text-[11px] text-muted-foreground">{logoAvailable || !biz ? 'Shown on the SVG download and the printed poster.' : <>This business has no logo yet. {editLink}</>}</p>
                </div>
                <Switch checked={includeLogo && logoAvailable} onCheckedChange={setLogo} disabled={!logoAvailable} aria-label="Logo in the centre" className="data-[unchecked]:bg-muted-foreground/30" />
              </div>
            </div>
          </FormSection>
        </div>

        <aside className="space-y-4 md:border-l md:border-border/70 md:pl-6" aria-label="Preview">
          <div className="space-y-2">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">QR code</p>
            <QrPreview fg={fgColor} bg={bgColor} logoUrl={includeLogo && logoAvailable ? biz?.logoUrl ?? null : null} />
            <p className={cn('flex items-start justify-center gap-1 text-center text-[11px]', quality.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400')}>
              {quality.ok ? <CheckCircle2 className="mt-px size-3 shrink-0" /> : <AlertTriangle className="mt-px size-3 shrink-0" />}
              {quality.text}
            </p>
          </div>
          <div className="space-y-2">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">What customers see</p>
            <PagePreview biz={biz} booking={showBooking && !bookingProblem} review={showReview && !reviewProblem} social={showSocial && !socialProblem} />
            <p className="text-center text-[10px] text-muted-foreground">Your unique link is created when you save.</p>
          </div>
        </aside>
      </div>
    </Modal>
  );
}

const imageUrl = (q: AllInOneQr, format: 'png' | 'svg', download = false) => `/api/reviews/all-in-one-qr/${q.id}/image?format=${format}${download ? '&download=1' : ''}`;

function printPoster(q: AllInOneQr) {
  const w = window.open('', '_blank', 'width=720,height=960');
  if (!w) return toast.error('Allow pop-ups to print the poster.');
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
  const parts = [q.showBooking && 'Book an appointment', q.showReview && 'Leave a review', q.showSocial && 'Follow us'].filter(Boolean) as string[];
  w.document.write(`<!doctype html><html><head><title>${esc(q.label)}</title><style>
    body{font-family:system-ui,sans-serif;margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;color:#0f172a}
    .p{width:520px;text-align:center;border:2px solid #e2e8f0;border-radius:24px;padding:40px}
    h1{font-size:30px;margin:0 0 6px}h2{font-size:18px;font-weight:500;margin:0 0 24px;color:#475569}
    img{width:340px;height:340px}p{font-size:14px;color:#475569;margin:20px 0 0}.u{font-size:11px;word-break:break-all;color:#94a3b8;margin-top:12px}
    @media print{.p{border:none}}</style></head><body><div class="p">
    <h1>${esc(q.business.name)}</h1><h2>${esc(parts.join(' · '))}</h2>
    <img src="${imageUrl(q, 'svg')}" alt="QR code" onload="setTimeout(()=>print(),300)"/>
    <p>Scan with your phone camera.</p><div class="u">${esc(q.url)}</div></div></body></html>`);
  w.document.close();
}

export default function AllInOneQrPage() {
  const [businessId, setBusinessId] = useState('');
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<AllInOneQr | null>(null);
  const { data, error, loading, reload } = useApi<AllInOneQr[]>('/api/reviews/all-in-one-qr');
  const options = useApi<Options>('/api/reviews/all-in-one-qr/options');
  const rows = (data ?? []).filter((q) => !businessId || q.business.id === businessId);

  const remove = async (q: AllInOneQr) => {
    setBusyId(q.id);
    try {
      await api(`/api/reviews/all-in-one-qr/${q.id}`, { method: 'DELETE' });
      toast.success('QR code deleted.');
      await reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };
  const share = (q: AllInOneQr) => {
    const text = `Book an appointment, leave a review or follow ${q.business.name}, all in one place: ${q.url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };

  return (
    <div className="space-y-4">
      <PageHead
        title="All-in-one QR"
        subtitle="One QR code for booking, Google reviews and your social media pages. Your other QR codes are unchanged."
        actions={<Button size="sm" className="gap-1.5" onClick={() => setOpen(true)}><Plus className="size-3.5" /> New all-in-one QR</Button>}
      />
      <div className="flex flex-wrap items-center gap-2"><BusinessPicker value={businessId} onChange={setBusinessId} /></div>
      {error ? <ErrorPanel message={error} onRetry={reload} /> : loading && !data ? <Card><Skeleton /></Card> : !rows.length ? (
        <Card><Empty title="No all-in-one QR codes yet" body="Print one QR at the counter so customers can book their next visit, review you on Google and follow you, without three separate codes." action={<Button size="sm" onClick={() => setOpen(true)}>New all-in-one QR</Button>} /></Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((q) => (
            <Card key={q.id} className="flex gap-3 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageUrl(q, 'svg')} alt={`QR code for ${q.label}`} className="size-24 shrink-0 rounded-md border bg-white p-1" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium">{q.label}</p>
                <p className="truncate text-[11px] text-muted-foreground">{q.business.name}{!q.business.active && ' · inactive'}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {q.showBooking && <Pill tone="green">Booking</Pill>}
                  {q.showReview && <Pill tone="amber">Review</Pill>}
                  {q.showSocial && <Pill>Social{q.socialCount ? ` · ${q.socialCount}` : ''}</Pill>}
                  <Pill tone="sky">{q.scans} scans</Pill>
                </div>
                {(q.missing.length > 0 || !q.business.active) && (
                  <p className="mt-1 flex items-start gap-1 text-[10px] text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-px size-3 shrink-0" />
                    {!q.business.active ? 'Business is inactive, so the page shows "not found".' : `${q.missing.map((m) => MISSING_TEXT[m]).join(', ')}. Hidden on the page until added.`}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-1">
                  <Button size="icon-sm" variant="outline" className="size-7" title="Copy link" aria-label="Copy link" onClick={async () => (await copyText(q.url)) ? toast.success('Link copied.') : toast.error(q.url)}><Copy className="size-3.5" /></Button>
                  <Button size="icon-sm" variant="outline" className="size-7" title="Open page" aria-label="Open page" render={<a href={q.url} target="_blank" rel="noopener noreferrer" />}><ExternalLink className="size-3.5" /></Button>
                  <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]" render={<a href={imageUrl(q, 'png', true)} />}><Download className="size-3" /> PNG</Button>
                  <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]" render={<a href={imageUrl(q, 'svg', true)} />}><Download className="size-3" /> SVG</Button>
                  <Button size="icon-sm" variant="outline" className="size-7" title="Share on WhatsApp" aria-label="Share on WhatsApp" onClick={() => share(q)}><Share2 className="size-3.5" /></Button>
                  <Button size="icon-sm" variant="outline" className="size-7" title="Print poster" aria-label="Print poster" onClick={() => printPoster(q)}><Printer className="size-3.5" /></Button>
                  <Button size="icon-sm" variant="ghost" className="size-7 text-destructive" title="Delete" aria-label="Delete" disabled={busyId === q.id} onClick={() => setToDelete(q)}><Trash2 className="size-3.5" /></Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      <ConfirmationDialog
        isOpen={!!toDelete}
        onOpenChange={(o) => { if (!o) setToDelete(null); }}
        title="Delete this QR code?"
        description="Its page stops working straight away. Your booking page, review page and other QR codes are not affected."
        details={toDelete ? <span><span className="font-medium">{toDelete.label}</span> · {toDelete.business.name}</span> : undefined}
        notes={['Printed copies of this QR code will show "not found".']}
        confirmText="Delete QR code"
        variant="destructive"
        onConfirm={async () => { const q = toDelete; setToDelete(null); if (q) await remove(q); }}
      />
      {open && <AllInOneForm onClose={() => setOpen(false)} onSaved={reload} defaultBusinessId={businessId} options={options.data} />}
    </div>
  );
}
