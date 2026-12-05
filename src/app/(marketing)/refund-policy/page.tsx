"use client";

import { Landmark } from "lucide-react";
import { LegalContact, LegalLink, LegalList, LegalP, LegalPage, type LegalSection } from "@/components/marketing/legal-page";

const SECTIONS: LegalSection[] = [
  {
    id: "subscriptions",
    title: "SaaS Subscriptions",
    content: (
      <>
        <LegalP>Our software platform is provided on a subscription basis (monthly or annually).</LegalP>
        <LegalList
          items={[
            "Subscription payments are non-refundable once the billing cycle begins, except in the cases listed under Refund Eligibility below.",
            "Plans do not renew automatically. We never debit your card or bank account without you paying for a renewal yourself.",
          ]}
        />
      </>
    ),
  },
  {
    id: "cancellation",
    title: "How to Cancel",
    content: (
      <LegalList
        ordered
        items={[
          "Each plan period is a one-time payment. To stop using ChatNexGen, simply do not renew when the period ends. You will not be charged again.",
          "Your workspace stays active until the end of the period you have already paid for.",
          "To close your account and have your data deleted, email support@chatnexgen.online from your registered email address.",
        ]}
      />
    ),
  },
  {
    id: "eligibility",
    title: "Refund Eligibility",
    content: (
      <>
        <LegalP>You get a full refund of the affected payment in these cases:</LegalP>
        <LegalList
          items={[
            "You were charged twice for the same payment, or charged an amount different from the price shown at checkout.",
            "Your payment succeeded but your workspace was not activated, and we could not fix it within 2 business days of you telling us.",
          ]}
        />
        <LegalP>Please request a refund within 14 days of the charge by emailing support@chatnexgen.online with your registered email and the payment reference.</LegalP>
      </>
    ),
  },
  {
    id: "refund-timeline",
    title: "How Refunds Are Paid",
    content: (
      <LegalList
        items={[
          "We review every refund request and reply within 2 business days.",
          "Approved refunds are started within 2 business days of approval.",
          "The money goes back to the original payment method (card, UPI, net banking or wallet) through our payment gateway. We do not refund in cash or to a different account.",
          "Your bank or card issuer usually credits it within 5 to 7 business days after we start the refund. We send you the refund reference by email.",
        ]}
      />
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
            <>Please contact us before raising a chargeback with your bank. Most billing problems are fixed faster directly, and refunds are paid as described in <LegalLink href="#refund-timeline">How Refunds Are Paid</LegalLink>.</>,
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
      meta="Last updated: December 2026"
      sections={SECTIONS}
      intro={
        <>
          At ChatNexGen, operated by <strong className="font-semibold text-[var(--m-text-heading)]">Brightwave Digital Products LLP</strong>, we deliver enterprise-grade WhatsApp CRM and communication automation services. This policy explains how to cancel, when you are eligible for a refund, and how and when refunds are paid.
        </>
      }
    />
  );
}
