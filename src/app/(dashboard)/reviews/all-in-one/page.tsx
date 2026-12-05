'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { AlertTriangle, CalendarCheck, Copy, Download, ExternalLink, Loader2, Plus, Printer, Share2, Star, Trash2, Users } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { BusinessPicker, Card, copyText, Empty, ErrorPanel, Field, Modal, PageHead, Pill, Skeleton, SmallInput, useApi, type ReviewBusiness } from '@/components/reviews/shared';
import { api } from '@/lib/campaigns/api';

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

function SectionToggle({ checked, onChange, icon, title, note, problem }: { checked: boolean; onChange: (v: boolean) => void; icon: ReactNode; title: string; note: ReactNode; problem?: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/70 p-2.5 has-[:checked]:border-primary/40 has-[:checked]:bg-primary/5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 rx-check" />
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium">{title}</span>
        <span className="block text-[11px] text-muted-foreground">{note}</span>
        {checked && problem && <span className="mt-1 flex items-start gap-1 text-[11px] text-amber-700 dark:text-amber-400"><AlertTriangle className="mt-px size-3 shrink-0" />{problem}</span>}
      </span>
    </label>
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
  const editLink = biz ? <Link href="/reviews/businesses" className="underline underline-offset-2">Add it under Businesses</Link> : null;
  const reviewProblem = biz && !biz.googleReviewUrl ? <>This business has no Google review link. {editLink}</> : null;
  const socialProblem = biz && !biz.socialLinks?.length ? <>This business has no social media links. {editLink}</> : null;
  const bookingProblem = options && !options.booking ? <>Your booking page isn&apos;t ready yet. Finish Business Setup first.</> : null;

  const save = async () => {
    if (!businessId) return setError('Choose a business.');
    if (label.trim().length < 2) return setError('Give the QR code a name.');
    if (!showBooking && !showReview && !showSocial) return setError('Turn on at least one section.');
    setBusy(true);
    setError(null);
    try {
      await api('/api/reviews/all-in-one-qr', { method: 'POST', json: { businessId, label, showBooking, showReview, showSocial, fgColor, bgColor, includeLogo } });
      toast.success('All-in-one QR code created.');
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title="New all-in-one QR code" subtitle="One QR opens a page where customers can book, leave a Google review and follow you." onClose={onClose} busy={busy}>
      <div className="space-y-3">
        <Field label="Business *"><BusinessPicker value={businessId} onChange={setBusinessId} allowAll={false} className="w-full" /></Field>
        <Field label="Name *"><SmallInput autoFocus value={label} onChange={(e) => setLabel(e.target.value)} maxLength={160} placeholder="Reception counter" /></Field>
        <div className="space-y-2">
          <p className="text-[11px] font-medium text-muted-foreground">What the page shows</p>
          <SectionToggle
            checked={showBooking}
            onChange={setBooking}
            icon={<CalendarCheck className="size-3.5" />}
            title="Book an appointment"
            note={options?.booking ? <>Opens your booking page ({options.booking.name})</> : 'Opens your public booking page'}
            problem={bookingProblem}
          />
          <SectionToggle checked={showReview} onChange={setReview} icon={<Star className="size-3.5" />} title="Leave a Google review" note="Opens your review page, which leads happy customers to Google" problem={reviewProblem} />
          <SectionToggle
            checked={showSocial}
            onChange={setSocial}
            icon={<Users className="size-3.5" />}
            title="Social media links"
            note={biz?.socialLinks?.length ? `${biz.socialLinks.length} link${biz.socialLinks.length === 1 ? '' : 's'} from this business` : 'The social links saved on this business'}
            problem={socialProblem}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="QR color"><input type="color" value={fgColor} onChange={(e) => setFg(e.target.value)} className="h-8 w-full cursor-pointer rounded-md border border-input bg-background" /></Field>
          <Field label="Background"><input type="color" value={bgColor} onChange={(e) => setBg(e.target.value)} className="h-8 w-full cursor-pointer rounded-md border border-input bg-background" /></Field>
        </div>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={includeLogo} onChange={(e) => setLogo(e.target.checked)} disabled={!!biz && !biz.logoUrl} className="size-4 rx-check" />
          Put the business logo in the centre (SVG and poster){biz && !biz.logoUrl && <span className="text-[11px] text-muted-foreground"> · no logo yet</span>}
        </label>
        <p className="text-[10px] text-muted-foreground">Keep strong contrast between the two colors so every phone can scan it.</p>
      </div>
      {error && <p className="mt-3 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive" role="alert">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button size="sm" className="gap-1.5" onClick={save} disabled={busy}>{busy && <Loader2 className="size-3.5 animate-spin" />} Create QR code</Button>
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
