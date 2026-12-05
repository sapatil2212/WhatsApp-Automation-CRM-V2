"use client";

import { Landmark } from "lucide-react";
import { LegalContact, LegalList, LegalP, LegalPage, type LegalSection } from "@/components/marketing/legal-page";

const SECTIONS: LegalSection[] = [
  {
    id: "subscriptions",
    title: "SaaS Subscriptions",
    content: (
      <>
        <LegalP>Our software platform is provided on a subscription basis (monthly or annually).</LegalP>
        <LegalList
          items={[
            "Subscribing plans carry a flat rate pass-through for Meta Business Platform usage fees without markups.",
            "All subscription payments are non-refundable once the billing cycle begins.",
            "You can cancel your subscription at any time to avoid future renewals; your dashboard access will remain active until the end of your prepaid period.",
          ]}
        />
      </>
    ),
  },
  {
    id: "setup-fees",
    title: "Account Onboarding & Setup Fees",
    content: (
      <>
        <LegalP>Setup and integration fees cover the direct labor involved in configuring your Meta Business Manager, applying for WhatsApp Business Account status, and mapping numbers.</LegalP>
        <LegalList items={["These onboarding fees are non-refundable once configuration or account consultation has commenced."]} />
      </>
    ),
  },
  {
    id: "custom-development",
    title: "Custom Development Workflows",
    content: (
      <>
        <LegalP>Fees collected for custom chatbot integrations, dedicated API plugins, webhook configurations, and customized flow building are governed by project-specific service level agreements (SLAs).</LegalP>
        <LegalList items={["Since custom engineering involves dedicated development resources, these items are non-refundable once development milestones begin."]} />
      </>
    ),
  },
  {
    id: "consultation",
    title: "Consultation Services",
    content: (
      <LegalP>
        Fees for professional consultation sessions, strategy planning calls, and Meta compliance audits are earned upon booking. If you need to reschedule a consulting slot, you must contact your representative at least 24 hours in advance. No-shows or cancellations inside 24 hours are non-refundable.
      </LegalP>
    ),
  },
  {
    id: "billing-disputes",
    title: "Billing Disputes & Resolution",
    content: (
      <>
        <LegalP>If you identify a duplicate charge or billing error on your statement, you agree to raise an inquiry with our support department within 14 days of the invoice date.</LegalP>
        <LegalList
          items={[
            "We investigate all queries in good faith and correct verified platform glitches or billing errors immediately.",
            "Initiating unauthorized chargebacks without contacting our billing desk will result in immediate workspace lockouts and possible collection procedures.",
          ]}
        />
      </>
    ),
  },
  {
    id: "contact",
    title: "Contact Support",
    content: (
      <>
        <LegalP>For any queries regarding billing, invoice breakdowns, or cancellations, please contact our support desk:</LegalP>
        <LegalContact team="Billing & Customer Success Team" />
      </>
    ),
  },
];

export default function RefundPolicyPage() {
  return (
    <LegalPage
      icon={Landmark}
      badge="Refund policy"
      title="Subscription & Refund Policy"
      meta="Last updated: November 2026"
      sections={SECTIONS}
      intro={
        <>
          At ChatNexGen, operated by <strong className="font-semibold text-[var(--m-text-heading)]">Brightwave Digital Products LLP</strong>, we deliver enterprise-grade WhatsApp CRM and communication automation services. This policy clarifies terms regarding recurring subscriptions, setup configurations, custom developments, consulting sessions, and billing queries.
        </>
      }
    />
  );
}
