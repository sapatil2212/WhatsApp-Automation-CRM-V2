import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CalendarCheck, ChevronRight } from 'lucide-react';

import { GoogleLogo, SocialLogo } from '@/components/reviews/social-logo';
import { PLATFORM } from '@/lib/reviews/social-platforms';
import { publicAllInOne } from '@/server/services/all-in-one-qr.service';

export const metadata: Metadata = {
  title: 'Book, review & follow us',
  robots: { index: false, follow: false, nocache: true },
};

const safeLogo = (url: string | null) => (url && /^(https:\/\/|data:image\/(png|jpeg|webp|svg\+xml);base64,)/i.test(url) ? url : null);

/** Public target of an all-in-one QR code: booking, the Google review flow and social links on one page. */
export default async function AllInOneQrPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const page = await publicAllInOne(token);
  if (!page) notFound();

  const { business, bookingUrl, reviewUrl, socialLinks } = page;
  const logo = safeLogo(business.logoUrl);
  const nothing = !bookingUrl && !reviewUrl && !socialLinks.length;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900">
      <div className="mx-auto w-full max-w-md space-y-4">
        <header className="flex flex-col items-center text-center">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="size-16 rounded-2xl border border-slate-200 bg-white object-contain p-1.5" />
          ) : (
            <span className="grid size-16 place-items-center rounded-2xl bg-emerald-600 text-2xl font-bold text-white" aria-hidden>
              {business.name.trim().charAt(0).toUpperCase() || '•'}
            </span>
          )}
          <h1 className="mt-3 text-xl font-semibold leading-tight">{business.name}</h1>
          {business.category && <p className="text-[13px] text-slate-500">{business.category}</p>}
        </header>

        {bookingUrl && (
          <a
            href={bookingUrl}
            className="flex items-center gap-3 rounded-2xl bg-emerald-600 p-4 text-white shadow-sm transition-colors hover:bg-emerald-700"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/15"><CalendarCheck className="size-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">Book an appointment</span>
              <span className="block text-[12px] text-emerald-50/90">Pick a date and time that suits you</span>
            </span>
            <ChevronRight className="size-5 shrink-0" />
          </a>
        )}

        {reviewUrl && (
          <a
            href={reviewUrl}
            className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-colors hover:border-slate-300"
          >
            <GoogleLogo />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">Leave a Google review</span>
              <span className="block text-[12px] text-slate-500">Tell us honestly how your visit went</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-slate-400" />
          </a>
        )}

        {socialLinks.length > 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="follow-heading">
            <h2 id="follow-heading" className="text-[15px] font-semibold">Follow us</h2>
            <p className="text-[12px] text-slate-500">Find us on all our social pages</p>
            <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
              {socialLinks.map((s) => (
                <li key={`${s.platform}-${s.url}`}>
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="flex flex-col items-center gap-1.5 rounded-xl p-2 text-center transition-colors hover:bg-slate-50"
                  >
                    <SocialLogo platform={s.platform} />
                    <span className="w-full truncate text-[11px] text-slate-600">{PLATFORM[s.platform].label}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        {nothing && (
          <p className="rounded-2xl border border-slate-200 bg-white p-4 text-center text-[13px] text-slate-500">
            This page is being set up. Please check back soon.
          </p>
        )}

        <p className="pt-2 text-center text-[11px] text-slate-400">Powered by ChatNexGen</p>
      </div>
    </main>
  );
}
