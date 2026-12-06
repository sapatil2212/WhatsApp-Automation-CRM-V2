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
    id: "meta-data",
    title: "Data We Receive from Meta",
    content: (
      <>
        <LegalP>When you connect a WhatsApp Business Account, Meta gives ChatNexGen access to it through the WhatsApp Business Platform (Cloud API). Through that access we receive and store, for your account only:</LegalP>
        <LegalList
          items={[
            "Your WhatsApp Business Account ID, phone number ID and display phone number, and the access token Meta issues for them (stored encrypted).",
            "Messages your customers send to your business number, with their WhatsApp phone number and profile name.",
            "Delivery and read status of the messages you send, and the approval status of your message templates.",
          ]}
        />
        <LegalP>We use this data only to provide the Platform to you: showing your inbox, sending the messages and replies you or your automations create, and reporting on them. We do not sell it, use it for advertising, or share it with other ChatNexGen customers.</LegalP>
      </>
    ),
  },
  {
    id: "customer-data",
    title: "Your Customers’ and Patients’ Data",
    content: (
      <>
        <LegalP>Businesses use ChatNexGen to manage their own customers. For that data, the business is the data controller and ChatNexGen processes it on the business’s behalf and instructions. Depending on the features a business uses, this can include contact details, conversation history, bookings and appointments, and for clinics, patient profiles, consultation notes, prescriptions and uploaded medical documents.</LegalP>
        <LegalP>Health information is visible only to the clinic’s own staff accounts and, where a clinic gives a doctor their own login, only to the patients of that doctor. Customers and patients who want their data corrected or deleted should contact the business directly; see our <LegalLink href="/data-deletion">Data Deletion Instructions</LegalLink>.</LegalP>
      </>
    ),
  },
  {
    id: "ai",
    title: "AI Processing",
    content: (
      <>
        <LegalP>Some features use AI models to read and write text for you, for example suggested and automatic WhatsApp replies, template review, and, for clinics, turning a doctor’s dictation into consultation notes and draft prescriptions. To do this, the relevant message text, business information or dictation is sent to our AI providers (Anthropic, Google Gemini and OpenRouter) through their APIs.</LegalP>
        <LegalP>Voice recordings are sent only to be transcribed and are not stored by ChatNexGen. AI output is a draft: a doctor must review and approve every prescription before it is signed and sent.</LegalP>
      </>
    ),
  },
  {
    id: "service-providers",
    title: "Service Providers",
    content: (
      <>
        <LegalP>We share data only with the providers we need to run the Platform, and only for that purpose:</LegalP>
        <LegalList
          items={[
            "Meta Platforms, to send and receive WhatsApp messages.",
            "Anthropic, Google and OpenRouter, for the AI features described above.",
            "Razorpay, to process subscription payments (we never see or store full card details).",
            "Our hosting and email providers, to store data and send account emails such as verification codes and login details.",
            "Google Sheets, only if you choose to connect it.",
          ]}
        />
      </>
    ),
  },
  {
    id: "retention",
    title: "Data Retention",
    content: (
      <LegalP>We keep your data for as long as your account is active, so the Platform keeps working for you. When you ask us to delete it, we delete it within 7 working days (see <LegalLink href="/data-deletion">Data Deletion Instructions</LegalLink>), except records we must keep by law, such as invoices and payment records, which are kept only for the period the law requires. Sign-ups that are never verified are removed automatically.</LegalP>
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
      meta="Last updated: December 2026"
      sections={SECTIONS}
      intro={
        <>
          This Privacy Policy (the &quot;Policy&quot;) describes how ChatNexGen, a multi-tenant WhatsApp communication SaaS platform operated by <strong className="font-semibold text-[var(--m-text-heading)]">Brightwave Digital Products LLP</strong> (&quot;we&quot;, &quot;us&quot;, or &quot;our&quot;), collects, uses, maintains, and discloses information from users of our Platform. By accessing or using the ChatNexGen SaaS platform, you consent to the practices described in this Policy. If you do not agree, please do not use the Platform.
        </>
      }
    />
  );
}
