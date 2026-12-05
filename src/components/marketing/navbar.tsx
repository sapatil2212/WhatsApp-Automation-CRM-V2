"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, BarChart3, Bot, ChevronDown, Inbox, KanbanSquare, Megaphone, Menu, Plug, QrCode, Sparkles, X, type LucideIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useMarketingTheme } from "@/components/marketing/marketing-theme-provider";
import { OfferBanner } from "./offer-banner";
import { usePublicSettings } from "@/lib/cms/use-public-settings";
import { cn } from "@/lib/utils";

const NAV_LINKS = [
  { name: "Home", href: "/" },
  { name: "AI Automation", href: "/ai-automation" },
  { name: "Pricing", href: "/pricing" },
];

const FEATURE_LINKS: { name: string; desc: string; href: string; icon: LucideIcon }[] = [
  { name: "WhatsApp Campaigns", desc: "Personalized broadcasts to your whole opted-in list", href: "/whatsapp-marketing", icon: Megaphone },
  { name: "AI Automation", desc: "AI replies, chatbot flows and follow-ups", href: "/ai-automation", icon: Bot },
  { name: "Shared Team Inbox", desc: "One WhatsApp number for your whole team", href: "/shared-team-inbox", icon: Inbox },
  { name: "CRM and Pipelines", desc: "Leads, tags and deals in one place", href: "/crm", icon: KanbanSquare },
  { name: "QR Codes and Standees", desc: "Booking, Google review and social QR codes", href: "/#qr-codes", icon: QrCode },
  { name: "Analytics", desc: "Delivery, read and reply rates per campaign", href: "/analytics", icon: BarChart3 },
  { name: "Integrations", desc: "Connect your tools, webhooks and payments", href: "/integrations", icon: Plug },
];

/** Desktop "Features" menu: opens on hover or click, closes on Escape or an outside click. */
function FeaturesMenu({ active, linkCls }: { active: boolean; linkCls: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const enter = () => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(true);
  };
  const leave = () => {
    timer.current = setTimeout(() => setOpen(false), 150);
  };

  return (
    <div ref={ref} className="relative" onMouseEnter={enter} onMouseLeave={leave}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
        className={cn("flex items-center gap-1 text-xs font-semibold tracking-wide transition-colors whitespace-nowrap", active || open ? "text-emerald-500" : linkCls)}
      >
        Features <ChevronDown className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")} />
      </button>
      <div
        className={cn(
          "absolute left-1/2 top-full z-50 w-[560px] -translate-x-1/2 pt-4 transition-all duration-200 ease-out",
          open ? "visible translate-y-0 opacity-100" : "invisible -translate-y-1 opacity-0"
        )}
      >
        <div className="overflow-hidden rounded-2xl border border-[var(--m-border-primary)] bg-[var(--m-bg-primary)] shadow-2xl shadow-black/30">
          <div className="grid grid-cols-2 gap-1 p-2">
            {FEATURE_LINKS.map((f) => (
              <Link key={f.href} href={f.href} onClick={() => setOpen(false)} className="group flex items-start gap-3 rounded-xl p-3 transition-colors hover:bg-[var(--m-bg-secondary)]">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-500/10 text-emerald-500 transition-colors group-hover:bg-emerald-600 group-hover:!text-white">
                  <f.icon className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-[var(--m-text-heading)]">{f.name}</span>
                  <span className="block text-[11px] leading-snug text-[var(--m-text-tertiary)]">{f.desc}</span>
                </span>
              </Link>
            ))}
          </div>
          <Link href="/features" onClick={() => setOpen(false)} className="group flex items-center justify-between border-t border-[var(--m-border-primary)] bg-[var(--m-bg-secondary)]/60 px-5 py-3 text-xs font-semibold text-[var(--m-text-heading)] hover:text-emerald-500">
            <span className="flex items-center gap-2"><Sparkles className="size-3.5 text-emerald-500" /> See all features</span>
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-1" />
          </Link>
        </div>
      </div>
    </div>
  );
}

const MOBILE_LINKS = [
  { name: "Shared Inbox", href: "/shared-team-inbox" },
  { name: "CRM Engine", href: "/crm" },
  { name: "Analytics Dashboard", href: "/analytics" },
  { name: "Enterprise Readiness", href: "/enterprise" },
  { name: "Security & Compliance", href: "/security" },
  { name: "About Us", href: "/about-us" },
];

export function GlassNavbar() {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { resolvedTheme } = useMarketingTheme();
  const { settings } = usePublicSettings();

  const logoSrc =
    resolvedTheme === "light"
      ? settings.site_branding.logoLightUrl || "/images/logo/chatnexgen-logo-light.png"
      : settings.site_branding.logoDarkUrl || "/images/logo/chatnexgen-logo.png";

  // Track scroll position (only re-renders when crossing the threshold).
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Session check runs once on mount.
  useEffect(() => {
    let cancelled = false;
    createClient()
      .auth.getSession()
      .then(({ data: { session } }) => {
        if (!cancelled) setIsLoggedIn(!!session);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // On the home page the bar is fully transparent over the hero until the page scrolls.
  const transparent = pathname === "/" && !scrolled && !isOpen;
  const linkCls = "text-[var(--m-text-secondary)] hover:text-[var(--m-text-heading)]";
  const ctaHref = isLoggedIn ? "/dashboard" : "/signup";
  const ctaLabel = isLoggedIn ? "Dashboard" : "Start for free";

  return (
    <>
      <header className="fixed top-0 inset-x-0 z-50">
        {pathname === "/" && <OfferBanner />}
        <div
          className={cn(
            "h-16 border-b transition-colors duration-300 ease-out px-8 sm:px-20 lg:px-32",
            transparent
              ? "border-transparent bg-transparent"
              : "border-[var(--m-border-primary)] bg-[var(--m-bg-primary)]"
          )}
        >
        <div className="mx-auto flex h-full max-w-[1360px] items-center justify-between">
          <Link href="/" className="flex items-center shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={logoSrc}
              alt={settings.site_branding.siteName || "ChatNexGen Logo"}
              className="h-8 w-auto object-contain"
            />
          </Link>

          <nav className="hidden md:flex items-center gap-6">
            {NAV_LINKS.slice(0, 1).map((link) => (
              <Link key={link.href} href={link.href} className={cn("text-xs font-semibold tracking-wide transition-colors whitespace-nowrap", pathname === link.href ? "text-emerald-500" : linkCls)}>
                {link.name}
              </Link>
            ))}
            <FeaturesMenu active={pathname === "/features" || FEATURE_LINKS.some((f) => f.href === pathname)} linkCls={linkCls} />
            {NAV_LINKS.slice(1).map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={cn(
                  "text-xs font-semibold tracking-wide transition-colors whitespace-nowrap",
                  pathname === link.href ? "text-emerald-500" : linkCls
                )}
              >
                {link.name}
              </Link>
            ))}
          </nav>

          <div className="hidden md:flex items-center gap-3 shrink-0">
            {!isLoggedIn && (
              <Link href="/login" className={cn("text-xs font-semibold transition-colors px-3 py-1.5 whitespace-nowrap", linkCls)}>
                Log in
              </Link>
            )}
            <Link
              href={ctaHref}
              className="group inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[#00C975] px-5 py-2.5 text-xs font-semibold !text-white shadow-[0_6px_24px_rgba(0,201,117,0.3)] transition-all duration-300 ease-out hover:-translate-y-px hover:bg-[#00B368]"
            >
              {ctaLabel}
              <ArrowRight className="size-4 transition-transform duration-300 ease-out group-hover:translate-x-1" />
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setIsOpen((v) => !v)}
            aria-label={isOpen ? "Close menu" : "Open menu"}
            aria-expanded={isOpen}
            className="md:hidden w-9 h-9 border flex items-center justify-center bg-[var(--m-bg-secondary)] border-[var(--m-border-primary)] text-[var(--m-text-secondary)] hover:text-[var(--m-text-heading)]"
          >
            {isOpen ? <X className="size-4" /> : <Menu className="size-4" />}
          </button>
        </div>
        </div>
      </header>

      {isOpen && (
        <div style={{ top: "calc(4rem + var(--offer-banner-h, 0px))" }} className="fixed inset-x-0 bottom-0 z-40 p-6 flex flex-col justify-between md:hidden bg-[var(--m-bg-primary)] overflow-y-auto">
          <div className="space-y-6">
            <div className="flex flex-col gap-4">
              <span className="text-[10px] uppercase font-bold tracking-widest text-[var(--m-text-muted)]">
                Navigation
              </span>
              {NAV_LINKS.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setIsOpen(false)}
                  className="text-sm font-bold text-[var(--m-text-primary)] hover:text-emerald-500"
                >
                  {link.name}
                </Link>
              ))}
            </div>
            <div className="flex flex-col gap-3">
              <span className="text-[10px] uppercase font-bold tracking-widest text-[var(--m-text-muted)]">
                Features
              </span>
              <div className="grid gap-1">
                {FEATURE_LINKS.map((f) => (
                  <Link key={f.href} href={f.href} onClick={() => setIsOpen(false)} className="flex items-center gap-3 rounded-lg py-1.5 text-xs font-semibold text-[var(--m-text-secondary)] hover:text-emerald-500">
                    <f.icon className="size-4 text-emerald-500" /> {f.name}
                  </Link>
                ))}
                <Link href="/features" onClick={() => setIsOpen(false)} className="flex items-center gap-3 py-1.5 text-xs font-semibold text-emerald-500">
                  <ArrowRight className="size-4" /> See all features
                </Link>
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <span className="text-[10px] uppercase font-bold tracking-widest text-[var(--m-text-muted)]">
                Solutions
              </span>
              <div className="grid grid-cols-2 gap-3">
                {MOBILE_LINKS.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setIsOpen(false)}
                    className="text-xs font-semibold text-[var(--m-text-secondary)] hover:text-emerald-500"
                  >
                    {link.name}
                  </Link>
                ))}
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-3 mt-8">
            {!isLoggedIn && (
              <Link href="/login" onClick={() => setIsOpen(false)} className="w-full text-center text-xs font-bold py-3 border border-[var(--m-border-primary)] bg-[var(--m-bg-tertiary)] text-[var(--m-text-primary)]">
                Log in
              </Link>
            )}
            <Link
              href={ctaHref}
              onClick={() => setIsOpen(false)}
              className="group inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#00C975] py-3 text-xs font-semibold !text-white shadow-[0_6px_24px_rgba(0,201,117,0.3)] transition-all duration-300 ease-out hover:bg-[#00B368]"
            >
              {ctaLabel}
              <ArrowRight className="size-4 transition-transform duration-300 ease-out group-hover:translate-x-1" />
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
