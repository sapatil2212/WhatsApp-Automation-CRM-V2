"use client";

import { Scale } from "lucide-react";
import { LegalContact, LegalList, LegalP, LegalPage, type LegalSection } from "@/components/marketing/legal-page";

const SECTIONS: LegalSection[] = [
  {
    id: "subscription",
    title: "SaaS Subscription & Billing",
    content: (
      <>
        <LegalP>Subscribing to ChatNexGen grants your business a non-exclusive, non-transferable, revocable license to access our platform services.</LegalP>
        <LegalList
          items={[
            "Subscriptions are billed monthly or annually in advance based on the plan selected.",
            "Setup fees (if applicable) and custom configuration/consulting fees are collected prior to service provisioning.",
            "Failure to pay active subscription invoices will result in account lockout and eventual data purge.",
          ]}
        />
      </>
    ),
  },
  {
    id: "acceptable-use",
    title: "User Responsibilities & Acceptable Use",
    content: (
      <>
        <LegalP>You agree to use ChatNexGen only for lawful business operations and in absolute compliance with local, national, and international laws.</LegalP>
        <LegalList
          items={[
            "You must verify and manage the permissions of any team member added to your workspace.",
            "You are responsible for obtaining explicit opt-in consent from end-users/customers before messaging them.",
            "You are prohibited from using this Platform to distribute spam, fraudulent deals, threat messages, or unsolicited marketing material.",
            "You must not reverse engineer, decompile, or attempt to disrupt the performance of our SaaS nodes.",
          ]}
        />
      </>
    ),
  },
  {
    id: "meta-compliance",
    title: "Meta & WhatsApp Policy Compliance",
    content: (
      <>
        <LegalP>ChatNexGen operates using the official WhatsApp Business API provided by Meta. All customers must comply with Meta&apos;s developer policies and WhatsApp Business Platform guidelines.</LegalP>
        <LegalList
          items={[
            "You represent that your business profile, logos, and links submitted for verification are authentic.",
            "Bulk blasting, automated message bombing, and scrapers are strictly prohibited.",
            "You agree to comply with WhatsApp's template pre-approval workflows.",
          ]}
        />
      </>
    ),
  },
  {
    id: "suspension",
    title: "Account Suspension & Termination",
    content: (
      <>
        <LegalP>We reserve the right to suspend or permanently terminate your workspace access, without refund, under the following circumstances:</LegalP>
        <LegalList
          items={[
            "Detection of unauthorized bulk messaging or automated spam reports from WhatsApp users.",
            "Suspension or termination of your WhatsApp Business Account (WABA) by Meta due to policy violations.",
            "Non-compliance with acceptable usage policies or local governing regulations.",
          ]}
        />
      </>
    ),
  },
  {
    id: "ip",
    title: "Intellectual Property",
    content: (
      <LegalP>
        All technology, graphic user interfaces, chatbot designs, workflow visualizations, logos, and custom code modules remain the exclusive intellectual property of Brightwave Digital Products LLP or its licensors. You may not distribute, reproduce, or reverse engineer any portion of our software.
      </LegalP>
    ),
  },
  {
    id: "disclaimers",
    title: "Service Limitations & Disclaimers",
    content: (
      <>
        <LegalP>ChatNexGen is provided on an &quot;AS IS&quot; and &quot;AS AVAILABLE&quot; basis. While we maintain a high standard of platform stability, we do not warrant that service will be uninterrupted.</LegalP>
        <LegalList
          items={[
            "We are not responsible for delivery delays or downtime caused directly by Meta/WhatsApp API node failures.",
            "We do not control client carrier connections or recipient network coverage.",
          ]}
        />
      </>
    ),
  },
  {
    id: "governing-law",
    title: "Governing Law & Jurisdiction",
    content: (
      <LegalP>
        These Terms and any dispute arising from the use of this Platform shall be governed by, interpreted, and enforced in accordance with the laws of <strong className="font-semibold text-[var(--m-text-heading)]">India</strong>. Any disputes shall be subject to the exclusive jurisdiction of the courts located in <strong className="font-semibold text-[var(--m-text-heading)]">Pune, Maharashtra, India</strong>.
      </LegalP>
    ),
  },
  {
    id: "contact",
    title: "Contact Us",
    content: (
      <>
        <LegalP>If you have questions regarding these Terms &amp; Conditions, contact our operations desk:</LegalP>
        <LegalContact />
      </>
    ),
  },
];

export default function TermsAndConditionsPage() {
  return (
    <LegalPage
      icon={Scale}
      badge="Legal document"
      title="Terms & Conditions"
      meta="Last updated: November 2026"
      sections={SECTIONS}
      intro={
        <>
          Welcome to ChatNexGen. These Terms &amp; Conditions (&quot;Terms&quot;) govern your access to and use of the website, SaaS dashboard, automation engines, APIs, and customer relationship interfaces of ChatNexGen, operated by <strong className="font-semibold text-[var(--m-text-heading)]">Brightwave Digital Products LLP</strong> (&quot;we&quot;, &quot;us&quot;, or &quot;our&quot;). By subscribing to or utilizing our Platform, you agree to comply with and be bound by these Terms.
        </>
      }
    />
  );
}
