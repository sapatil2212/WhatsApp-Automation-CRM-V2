"use client";

import { Shield } from "lucide-react";
import { LegalContact, LegalLink, LegalList, LegalP, LegalPage, type LegalSection } from "@/components/marketing/legal-page";

const SECTIONS: LegalSection[] = [
  {
    id: "data-collection",
    title: "User Data Collection",
    content: (
      <>
        <LegalP>We collect personal details that you provide directly to us during registration, setup, and support inquiries. This may include:</LegalP>
        <LegalList
          items={[
            "Your name, company name, billing address, and account details.",
            "Email address (e.g., support details, correspondence logs).",
            "WhatsApp Business Account (WABA) numbers and integration tokens.",
          ]}
        />
      </>
    ),
  },
  {
    id: "crm-data",
    title: "CRM Data Storage",
    content: (
      <LegalP>
        All contact details, tags, logs, custom fields, and conversation histories uploaded or generated within the CRM dashboard are stored securely on our database. We employ advanced hosting architecture to ensure data isolation, high availability, and routine encrypted backups. Your customer records remain your property, and we act strictly as data processors for this information.
      </LegalP>
    ),
  },
  {
    id: "whatsapp",
    title: "WhatsApp Communication",
    content: (
      <LegalP>
        To facilitate communications through the WhatsApp Business API, we transmit messaging payloads (text templates, quick-reply responses, dynamic variables, and rich media assets) directly to Meta&apos;s servers. These communications comply fully with the WhatsApp Business Platform policies. We do not inspect message contents except as technically required to render the service, trigger workflows, or debug API performance.
      </LegalP>
    ),
  },
  {
    id: "cookies",
    title: "Cookies & Tracking Technologies",
    content: (
      <LegalP>
        We utilize persistent and session cookies to recognize authenticated user sessions, store dashboard configuration preferences, and monitor platform stability. You may opt to disable cookies in your browser settings, though doing so might affect platform performance and prevent access to certain interactive services.
      </LegalP>
    ),
  },
  {
    id: "analytics",
    title: "Analytics & Usage Metrics",
    content: (
      <LegalP>
        To maintain high-quality uptime and diagnose performance anomalies, we track system parameters, browser types, log events, and screen interactions. These analytics help us optimize loading times, evaluate user flow effectiveness, and security-audit suspicious logins.
      </LegalP>
    ),
  },
  {
    id: "security",
    title: "Security Practices",
    content: (
      <LegalP>
        Security is central to the ChatNexGen architecture. All data transfers between the browser and our servers are encrypted using TLS 1.3 (HTTPS). Core databases are isolated, and payment transactions are offloaded entirely to PCI-DSS compliant third-party payment gateways (e.g., Razorpay).
      </LegalP>
    ),
  },
  {
    id: "user-rights",
    title: "User Rights & Data Portability",
    content: (
      <LegalP>
        Under relevant data protection regulations (including GDPR and Indian IT policies), you retain the right to request access to, correction of, or portable exportation of the personal information stored in your account. To retrieve your data files, contact our compliance officer.
      </LegalP>
    ),
  },
  {
    id: "data-deletion",
    title: "Data Deletion Requests",
    content: (
      <LegalP>
        You may request complete and permanent deletion of your profile, CRM contact records, and metadata history at any time. Refer to our <LegalLink href="/data-deletion">Data Deletion Instructions</LegalLink> page or email our support desk. Upon validation, deletion is processed within 7 business days.
      </LegalP>
    ),
  },
  {
    id: "third-party",
    title: "Third-Party Integrations",
    content: (
      <LegalP>
        ChatNexGen integrates with third-party software (such as e-commerce systems, spreadsheet tools, and messaging networks). We are not responsible for the privacy policies of these external platforms. We advise checking their independent terms before configuring webhook endpoints or sync permissions.
      </LegalP>
    ),
  },
  {
    id: "contact",
    title: "Contact & Regulatory Information",
    content: (
      <>
        <LegalP>For questions, compliance requests, or grievance redressal regarding your data, contact our operations team:</LegalP>
        <LegalContact team="Compliance & Data Privacy Department" />
      </>
    ),
  },
];

export default function PrivacyPolicyPage() {
  return (
    <LegalPage
      icon={Shield}
      badge="Legal document"
      title="Privacy Policy"
      meta="Last updated: November 2026"
      sections={SECTIONS}
      intro={
        <>
          This Privacy Policy (the &quot;Policy&quot;) describes how ChatNexGen, a multi-tenant WhatsApp communication SaaS platform operated by <strong className="font-semibold text-[var(--m-text-heading)]">Brightwave Digital Products LLP</strong> (&quot;we&quot;, &quot;us&quot;, or &quot;our&quot;), collects, uses, maintains, and discloses information from users of our Platform. By accessing or using the ChatNexGen SaaS platform, you consent to the practices described in this Policy. If you do not agree, please do not use the Platform.
        </>
      }
    />
  );
}
