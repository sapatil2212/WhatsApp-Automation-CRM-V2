"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, ChevronRight, Mail, MapPin, Phone, type LucideIcon } from "lucide-react";
import { COMPANY_CONTACT } from "@/lib/company-contact";
import { cn } from "@/lib/utils";

export interface LegalSection {
  id: string;
  title: string;
  content: ReactNode;
}

const LEGAL_LINKS = [
  { href: "/privacy-policy", label: "Privacy Policy" },
  { href: "/terms-and-conditions", label: "Terms & Conditions" },
  { href: "/refund-policy", label: "Refund Policy" },
  { href: "/shipping-policy", label: "Shipping & Delivery" },
  { href: "/data-deletion", label: "Data Deletion" },
];

/** Paragraph, list and link styles shared by every legal page. */
export function LegalP({ children }: { children: ReactNode }) {
  return <p className="text-[14px] leading-7 text-[var(--m-text-secondary)]">{children}</p>;
}

export function LegalList({ items, ordered }: { items: ReactNode[]; ordered?: boolean }) {
  if (ordered) {
    return (
      <ol className="space-y-2.5">
        {items.map((it, i) => (
          <li key={i} className="flex gap-3 text-[14px] leading-7 text-[var(--m-text-secondary)]">
            <span className="mt-1 grid size-5 shrink-0 place-items-center rounded-full bg-emerald-500/10 text-[11px] font-semibold text-emerald-700">{i + 1}</span>
            <span className="min-w-0">{it}</span>
          </li>
        ))}
      </ol>
    );
  }
  return (
    <ul className="space-y-2">
      {items.map((it, i) => (
        <li key={i} className="flex gap-3 text-[14px] leading-7 text-[var(--m-text-secondary)]">
          <span aria-hidden className="mt-[11px] size-1.5 shrink-0 rounded-full bg-emerald-500" />
          <span className="min-w-0">{it}</span>
        </li>
      ))}
    </ul>
  );
}

export function LegalLink({ href, children }: { href: string; children: ReactNode }) {
  const cls = "font-medium text-emerald-700 underline decoration-emerald-500/40 underline-offset-2 hover:decoration-emerald-600";
  return href.startsWith("/") ? <Link href={href} className={cls}>{children}</Link> : <a href={href} className={cls}>{children}</a>;
}

/** Company contact block used at the end of each legal page. */
export function LegalContact({ team, extra }: { team?: string; extra?: ReactNode }) {
  return (
    <div className="mt-1 grid gap-4 rounded-2xl border border-[var(--m-border-primary)] bg-[var(--m-bg-secondary)]/60 p-5 sm:grid-cols-2">
      <div className="space-y-1">
        <p className="text-[14px] font-semibold text-[var(--m-text-heading)]">{COMPANY_CONTACT.company}</p>
        <p className="text-[13px] text-[var(--m-text-secondary)]">Operators of ChatNexGen (chatnexgen.online)</p>
        {team && <p className="text-[13px] text-[var(--m-text-tertiary)]">{team}</p>}
      </div>
      <div className="space-y-2 text-[13px] text-[var(--m-text-secondary)]">
        <p className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-emerald-600" /> <span><span className="font-medium">Registered office:</span> {COMPANY_CONTACT.office}</span></p>
        <p className="flex items-center gap-2">
          <Mail className="size-4 shrink-0 text-emerald-600" />
          <LegalLink href={`mailto:${COMPANY_CONTACT.email}`}>{COMPANY_CONTACT.email}</LegalLink>
        </p>
        <p className="flex items-start gap-2">
          <Phone className="mt-0.5 size-4 shrink-0 text-emerald-600" />
          <span>
            {COMPANY_CONTACT.phones.map((p, i) => (
              <span key={p.href}>{i > 0 && " / "}<LegalLink href={p.href}>{p.label}</LegalLink></span>
            ))}
            <span className="text-[var(--m-text-tertiary)]"> (phone &amp; WhatsApp)</span>
          </span>
        </p>
        {extra}
      </div>
    </div>
  );
}

/** Highlights the section currently being read. */
function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0]);
  const key = ids.join("|");
  useEffect(() => {
    const els = key.split("|").map((id) => document.getElementById(id)).filter((e): e is HTMLElement => Boolean(e));
    if (!els.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-96px 0px -65% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [key]);
  return active;
}

export function LegalPage({
  icon: Icon,
  badge,
  title,
  meta,
  intro,
  sections,
  numbered = true,
  footnote,
}: {
  icon: LucideIcon;
  badge: string;
  title: string;
  meta: string;
  intro: ReactNode;
  sections: LegalSection[];
  numbered?: boolean;
  footnote?: ReactNode;
}) {
  const pathname = usePathname();
  const ids = sections.map((s) => s.id);
  const active = useActiveSection(ids);
  const label = (s: LegalSection, i: number) => (numbered ? `${i + 1}. ${s.title}` : s.title);

  return (
    <div className="w-full px-6 pb-24 pt-10 sm:px-10 lg:px-16">
      <div className="mx-auto max-w-6xl">
        {/* Header */}
        <header className="border-b border-[var(--m-border-primary)] pb-8">
          <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[12px] text-[var(--m-text-muted)]">
            <Link href="/" className="hover:text-emerald-600">Home</Link>
            <ChevronRight className="size-3" />
            <span>Legal</span>
            <ChevronRight className="size-3" />
            <span className="text-[var(--m-text-secondary)]">{title}</span>
          </nav>
          <div className="mt-5 flex items-start gap-4">
            <span className="hidden size-12 shrink-0 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-600 sm:grid">
              <Icon className="size-6" />
            </span>
            <div className="min-w-0 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-600">{badge}</p>
              <h1 className="text-3xl font-bold tracking-tight text-[var(--m-text-heading)] sm:text-4xl">{title}</h1>
              <p className="text-[13px] text-[var(--m-text-tertiary)]">{meta} · Operated by Brightwave Digital Products LLP (India)</p>
            </div>
          </div>
          {/* Sibling legal pages */}
          <div className="mt-6 flex flex-wrap gap-2">
            {LEGAL_LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={pathname === l.href ? "page" : undefined}
                className={cn(
                  "rounded-full border px-3 py-1 text-[12px] font-medium transition-colors",
                  pathname === l.href
                    ? "border-emerald-500 bg-emerald-500/10 text-emerald-700"
                    : "border-[var(--m-border-primary)] text-[var(--m-text-secondary)] hover:border-emerald-500/50 hover:text-emerald-700",
                )}
              >
                {l.label}
              </Link>
            ))}
          </div>
        </header>

        <div className="mt-10 grid gap-10 lg:grid-cols-[230px_minmax(0,1fr)] lg:gap-14">
          {/* Table of contents */}
          <aside className="lg:sticky lg:top-24 lg:self-start">
            <details className="group rounded-xl border border-[var(--m-border-primary)] p-4 lg:hidden">
              <summary className="flex cursor-pointer list-none items-center justify-between text-[13px] font-semibold text-[var(--m-text-heading)]">
                On this page <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
              </summary>
              <ol className="mt-3 space-y-1.5">
                {sections.map((s, i) => (
                  <li key={s.id}><a href={`#${s.id}`} className="text-[13px] text-[var(--m-text-secondary)] hover:text-emerald-700">{label(s, i)}</a></li>
                ))}
              </ol>
            </details>
            <nav aria-label="On this page" className="hidden lg:block">
              <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--m-text-muted)]">On this page</p>
              <ol className="space-y-0.5 border-l border-[var(--m-border-primary)]">
                {sections.map((s, i) => (
                  <li key={s.id}>
                    <a
                      href={`#${s.id}`}
                      aria-current={active === s.id ? "location" : undefined}
                      className={cn(
                        "-ml-px block border-l-2 py-1.5 pl-3 text-[13px] leading-snug transition-colors",
                        active === s.id ? "border-emerald-500 font-medium text-emerald-700" : "border-transparent text-[var(--m-text-tertiary)] hover:text-[var(--m-text-heading)]",
                      )}
                    >
                      {label(s, i)}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
          </aside>

          {/* Body */}
          <article className="min-w-0 max-w-3xl">
            <div className="rounded-2xl border-l-4 border-emerald-500 bg-emerald-500/[0.06] px-5 py-4">
              <p className="text-[14px] leading-7 text-[var(--m-text-secondary)]">{intro}</p>
            </div>

            <div className="mt-10 space-y-10">
              {sections.map((s, i) => (
                <section key={s.id} id={s.id} className="scroll-mt-28 space-y-3">
                  <h2 className="flex items-baseline gap-3 text-lg font-semibold tracking-tight text-[var(--m-text-heading)] sm:text-xl">
                    {numbered && <span className="font-mono text-[13px] font-semibold text-emerald-600">{String(i + 1).padStart(2, "0")}</span>}
                    {s.title}
                  </h2>
                  <div className="space-y-3">{s.content}</div>
                </section>
              ))}
            </div>

            {footnote && <p className="mt-12 border-t border-[var(--m-border-primary)] pt-6 text-[12px] text-[var(--m-text-muted)]">{footnote}</p>}
          </article>
        </div>
      </div>
    </div>
  );
}
