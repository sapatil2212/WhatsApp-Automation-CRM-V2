"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Copy, Gift, X } from "lucide-react";
import { allowed, ctaHref, loadPublicOffers, remember, track, type Offer } from "./offer-popups";

type BannerOffer = Pick<Offer, "id" | "kind" | "title" | "body" | "ctaLabel" | "ctaUrl" | "promoCode">;

/**
 * Thin offer strip shown above the home page hero (Super Admin → Offers → Offer banner).
 * Closing it hides it for the offer's "How often" window; a view is counted once per page load.
 * Publishes its height as the --offer-banner-h CSS variable so the page can make room for it.
 */
export function OfferBanner() {
  const [offer, setOffer] = useState<Offer | null>(null);
  const viewed = useRef(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void loadPublicOffers().then((d) => {
      const o = d?.banner;
      if (!live || !o || !allowed(o)) return;
      setOffer(o);
      if (!viewed.current) {
        viewed.current = true;
        track(o.id, "view");
      }
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const el = box.current;
    if (!offer || !el) {
      root.style.setProperty("--offer-banner-h", "0px");
      return;
    }
    const sync = () => root.style.setProperty("--offer-banner-h", `${el.offsetHeight}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.setProperty("--offer-banner-h", "0px");
    };
  }, [offer]);

  if (!offer) return null;
  return (
    <div ref={box}>
    <OfferBannerStrip
      offer={offer}
      onCta={() => track(offer.id, "click")}
      onClose={() => {
        remember(offer);
        track(offer.id, "dismiss");
        setOffer(null);
      }}
    />
    </div>
  );
}

/** The strip itself; also used for the Super Admin preview. */
export function OfferBannerStrip({ offer, onClose, onCta, preview }: { offer: BannerOffer; onClose: () => void; onCta?: () => void; preview?: boolean }) {
  const [copied, setCopied] = useState(false);
  const href = ctaHref(offer as Offer);
  const external = /^https:\/\//.test(href);
  const hasCta = Boolean(offer.ctaLabel || offer.ctaUrl);

  const copy = async () => {
    if (!offer.promoCode) return;
    try {
      await navigator.clipboard.writeText(offer.promoCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the code is still visible */
    }
  };

  return (
    <div
      role="region"
      aria-label="Current offer"
      className="offer-banner relative overflow-hidden bg-gradient-to-r from-emerald-700 via-emerald-600 to-teal-600"
      style={{ color: "#ffffff" }}
    >
      <style>{`
        @keyframes offerShine { 0% { transform: translateX(-100%) } 60%, 100% { transform: translateX(250%) } }
        .offer-banner-shine { animation: offerShine 5s ease-in-out infinite; }
        @keyframes offerIn { from { opacity: 0; transform: translateY(-100%) } to { opacity: 1; transform: none } }
        .offer-banner { animation: offerIn .45s ease-out both; }
        @media (prefers-reduced-motion: reduce) { .offer-banner-shine, .offer-banner { animation: none } }
      `}</style>
      <span aria-hidden className="offer-banner-shine pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/15 to-transparent" />

      <div className="relative mx-auto flex min-h-10 max-w-[1360px] items-center justify-center gap-x-3 gap-y-1 px-10 py-1.5 text-center text-[12px] sm:flex-nowrap sm:text-[13px] flex-wrap">
        <Gift className="hidden size-4 shrink-0 sm:block" />
        <p className="min-w-0">
          {offer.title && <span className="font-semibold">{offer.title}</span>}
          {offer.title && offer.body && <span className="mx-1.5 opacity-60">·</span>}
          {offer.body && <span className="opacity-90">{offer.body}</span>}
        </p>

        {offer.promoCode && (
          <button
            type="button"
            onClick={copy}
            title="Copy code"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-dashed border-white/70 bg-white/15 px-2 py-0.5 font-mono text-[11px] font-bold tracking-wider transition-colors hover:bg-white/25"
            style={{ color: "#ffffff" }}
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            {copied ? "Copied" : offer.promoCode}
          </button>
        )}

        {hasCta && (
          <Link
            href={href}
            target={external ? "_blank" : undefined}
            rel={external ? "noopener noreferrer" : undefined}
            onClick={(e) => {
              if (preview) return e.preventDefault();
              onCta?.();
            }}
            className="group inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-emerald-700 shadow-sm transition-colors hover:bg-emerald-50"
            style={{ color: "#047857" }}
          >
            {offer.ctaLabel || "Claim offer"}
            <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
          </Link>
        )}

        <button
          type="button"
          onClick={onClose}
          aria-label="Close offer"
          className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full transition-colors hover:bg-white/15"
          style={{ color: "#ffffff" }}
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
