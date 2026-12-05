import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CalendarCheck, Check } from "lucide-react";

/** Fades the artwork's outer edges so no faint box shows where its background meets the section. */
const EDGE_FADE =
  "linear-gradient(to right, transparent, #000 3%, #000 97%, transparent), linear-gradient(to bottom, transparent, #000 1.5%, #000 97%, transparent)";

const POINTS = [
  "Patients book from a single WhatsApp chat, any time of day",
  "Date and time read from one reply, even in Marathi",
  "Automatic reminders before every visit",
  "Gentle follow-up when someone leaves a booking unfinished",
];

/** Home page: "Appointment booking" feature block shown above the Broadcast section. */
export function AppointmentBookingSection() {
  return (
    <section
      id="appointment-booking"
      // --m-bg-mint matches the background baked into the artwork, so it blends into the band.
      className="relative bg-[var(--m-bg-mint)] px-8 py-16 sm:px-20 sm:py-20 lg:px-32"
      aria-labelledby="appointment-booking-heading"
    >
      <div className="mx-auto grid max-w-[1360px] grid-cols-1 items-center gap-10 lg:grid-cols-2 lg:gap-16">
        <div className="space-y-5">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-600">
            <CalendarCheck className="size-3.5" /> Appointment booking
          </div>

          <div className="space-y-3">
            <h2
              id="appointment-booking-heading"
              className="text-3xl font-semibold leading-tight tracking-tight text-[var(--m-text-heading)] sm:text-4xl md:text-5xl"
            >
              Turn every chat into a <span className="text-emerald-600">confirmed appointment</span>
            </h2>
            <p className="max-w-xl text-sm leading-relaxed text-[var(--m-text-tertiary)]">
              When a patient messages about a problem, reply with care and a one-tap booking button. They pick a slot,
              submit, and get a confirmation with the doctor, date and time, all without a phone call.
            </p>
          </div>

          <ul className="grid gap-2.5 pt-1 sm:grid-cols-2">
            {POINTS.map((p) => (
              <li
                key={p}
                className="flex items-start gap-2.5 rounded-xl border border-[var(--m-border-primary)] bg-white/70 p-3 text-xs leading-snug text-[var(--m-text-secondary)]"
              >
                <span className="mt-px grid size-4 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-600">
                  <Check className="size-3" strokeWidth={3} />
                </span>
                {p}
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <Link
              href="/signup"
              className="group inline-flex items-center gap-2 rounded-lg bg-[#00C975] px-5 py-2.5 text-xs font-semibold !text-white shadow-[0_6px_24px_rgba(0,201,117,0.3)] transition-colors hover:bg-[#00B368]"
            >
              Automate bookings free <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
            </Link>
            <Link
              href="/features"
              className="text-xs font-semibold text-[var(--m-text-secondary)] transition-colors hover:text-emerald-600"
            >
              See all features →
            </Link>
          </div>
        </div>

        <div className="relative">
          <Image
            src="/images/appointment-booking.webp"
            alt="Patient books a dentist appointment on WhatsApp and receives a confirmation with name, date, time and doctor"
            width={1222}
            height={1287}
            sizes="(min-width: 1024px) 460px, 90vw"
            style={{
              maskImage: EDGE_FADE,
              WebkitMaskImage: EDGE_FADE,
              maskComposite: "intersect",
              WebkitMaskComposite: "source-in",
            }}
            className="relative mx-auto h-auto w-full max-w-[460px] transition-transform duration-500 ease-out hover:scale-[1.02]"
          />
        </div>
      </div>
    </section>
  );
}
