import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Send } from "lucide-react";

/** Fades the artwork's outer edges so no faint box shows where its near-white background meets the section. */
const EDGE_FADE =
  "linear-gradient(to right, transparent, #000 3%, #000 97%, transparent), linear-gradient(to bottom, transparent, #000 2%, #000 97%, transparent)";

const STEPS = [
  {
    title: "Upload your customer list",
    body: "Start with your customer list and upload it to reach your customers in one go.",
  },
  {
    title: "Choose your template",
    body: "Select a template for your campaign and customise your message before sending it.",
  },
  {
    title: "Schedule it or send now",
    body: "Choose when you want your campaign to go out. Send it immediately or schedule it for later.",
  },
  {
    title: "Check the summary before you send",
    body: "Review your campaign before sending it, including your audience and message details.",
  },
];

/** Home page: "Campaign manager" feature block shown under the appointment booking section. */
export function CampaignManagerSection() {
  return (
    <section
      id="campaign-manager"
      className="relative bg-white px-8 py-16 sm:px-20 sm:py-20 lg:px-32"
      aria-labelledby="campaign-manager-heading"
    >
      <div className="mx-auto grid max-w-[1360px] grid-cols-1 items-center gap-10 lg:grid-cols-2 lg:gap-16">
        <div className="space-y-5">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-600">
            <Send className="size-3.5" /> Campaign manager
          </div>

          <div className="space-y-3">
            <h2
              id="campaign-manager-heading"
              className="text-3xl font-semibold leading-tight tracking-tight text-[var(--m-text-heading)] sm:text-4xl md:text-5xl"
            >
              Send personalised messages to <span className="text-emerald-600">your customers</span>
            </h2>
            <p className="max-w-xl text-sm leading-relaxed text-[var(--m-text-tertiary)]">
              Four steps from a spreadsheet to a campaign that&apos;s out the door, and you can repeat it all over
              again, in minutes.
            </p>
          </div>

          <ol className="relative space-y-1 pt-1">
            {/* Connector running through the step numbers */}
            <span aria-hidden className="absolute bottom-7 left-[19px] top-8 w-px bg-emerald-500/20" />
            {STEPS.map((s, i) => (
              <li
                key={s.title}
                className="group relative flex gap-4 rounded-xl p-2 transition-colors hover:bg-emerald-500/[0.04]"
              >
                <span className="relative grid size-6 shrink-0 translate-x-[3px] translate-y-0.5 place-items-center rounded-full border border-emerald-500/30 bg-white text-[10px] font-bold tabular-nums text-emerald-600 transition-colors group-hover:border-emerald-500 group-hover:bg-emerald-500 group-hover:text-white">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-[var(--m-text-heading)]">{s.title}</h3>
                  <p className="text-xs leading-relaxed text-[var(--m-text-tertiary)]">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <Link
              href="/signup"
              className="group inline-flex items-center gap-2 rounded-lg bg-[#00C975] px-5 py-2.5 text-xs font-semibold !text-white shadow-[0_6px_24px_rgba(0,201,117,0.3)] transition-colors hover:bg-[#00B368]"
            >
              Start a campaign free <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
            </Link>
            <Link
              href="/whatsapp-marketing"
              className="text-xs font-semibold text-[var(--m-text-secondary)] transition-colors hover:text-emerald-600"
            >
              Learn about campaigns →
            </Link>
          </div>
        </div>

        <div className="relative lg:order-first">
          <Image
            src="/images/campaign-manager.webp"
            alt="Salon & Spa festive offer sent on WhatsApp, with campaign results: 2,480 sent, 2,431 delivered, 1,902 read and 214 replied"
            width={1222}
            height={1287}
            sizes="(min-width: 1024px) 460px, 90vw"
            className="relative mx-auto h-auto w-full max-w-[460px] transition-transform duration-500 ease-out hover:scale-[1.02]"
            style={{
              maskImage: EDGE_FADE,
              WebkitMaskImage: EDGE_FADE,
              maskComposite: "intersect",
              WebkitMaskComposite: "source-in",
            }}
          />
        </div>
      </div>
    </section>
  );
}
