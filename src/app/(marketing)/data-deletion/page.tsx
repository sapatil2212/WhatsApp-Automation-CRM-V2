"use client";

import { MessageCircle, Trash2 } from "lucide-react";
import { LegalContact, LegalLink, LegalList, LegalP, LegalPage, type LegalSection } from "@/components/marketing/legal-page";

// Keep these steps true to the product: deletion is handled by our support
// team on request (there is no self-service delete button in the app).
const SECTIONS: LegalSection[] = [
  {
    id: "how-to",
    title: "How to request data deletion",
    content: (
      <>
        <LegalList
          ordered
          items={[
            <>
              Email <LegalLink href="mailto:support@chatnexgen.online?subject=Data%20deletion%20request">support@chatnexgen.online</LegalLink> from the email address registered with your ChatNexGen account, with the subject <strong>&quot;Data deletion request&quot;</strong>. You can also message us on WhatsApp at the numbers below.
            </>,
            "Include your business name and the WhatsApp Business phone number connected to ChatNexGen, so we can find your account.",
            "We confirm that the request comes from the account owner. If it was sent from a different email address, we reply to your registered email address to confirm before deleting anything.",
            "Within 7 working days of confirmation, your data is permanently deleted and we email you to confirm that it is done.",
          ]}
        />
      </>
    ),
  },
  {
    id: "what-is-deleted",
    title: "What is deleted",
    content: (
      <>
        <LegalList
          items={[
            "Your ChatNexGen account, profile and team member logins.",
            "Your WhatsApp Business connection details, including the access tokens Meta issued to ChatNexGen for your account.",
            "Contacts, tags, notes, conversations and messages, message templates, campaigns, automations and flows.",
            "Appointments, patient records, consultations, prescriptions and uploaded documents, if you use the healthcare features.",
            "Files you uploaded and AI chat logs stored for your account.",
          ]}
        />
        <LegalP>
          We keep only what the law requires us to keep, such as invoices and payment records for tax purposes. These records are kept for the period the law requires and are not used for anything else.
        </LegalP>
      </>
    ),
  },
  {
    id: "meta-access",
    title: "Removing ChatNexGen’s access on Meta",
    content: (
      <LegalP>
        Deleting your data with us does not change your accounts on Meta. You can also remove ChatNexGen’s access to your WhatsApp Business Account at any time from your Meta Business settings, by removing ChatNexGen from the apps connected to that account. After that, ChatNexGen can no longer send or receive WhatsApp messages for you.
      </LegalP>
    ),
  },
  {
    id: "end-customers",
    title: "If you messaged a business that uses ChatNexGen",
    content: (
      <LegalP>
        If you are a customer or patient of a business that uses ChatNexGen, that business decides what happens to your data. Please ask the business directly to delete it. If you cannot reach them, email us with the business name and your WhatsApp number, and we will pass your request on and help them complete it.
      </LegalP>
    ),
  },
  {
    id: "contact",
    title: "Contact Support",
    content: (
      <>
        <LegalContact
          extra={
            <p className="flex items-center gap-2">
              <MessageCircle className="size-4 shrink-0 text-emerald-600" /> WhatsApp: +91 77458 68073 / +91 88305 53868
            </p>
          }
        />
        <LegalP>
          See our <LegalLink href="/privacy-policy">Privacy Policy</LegalLink> for how we collect and use data.
        </LegalP>
      </>
    ),
  },
];

export default function DataDeletionPage() {
  return (
    <LegalPage
      icon={Trash2}
      badge="Data deletion"
      title="User Data Deletion Instructions"
      meta="Last updated: December 2026"
      numbered={false}
      sections={SECTIONS}
      intro={
        <>
          You can ask us at any time to permanently delete your data from the ChatNexGen platform, operated by <strong className="font-semibold text-[var(--m-text-heading)]">Brightwave Digital Products LLP</strong>. This page explains how to make the request, what we delete and how long it takes.
        </>
      }
      footnote="ChatNexGen is operated by Brightwave Digital Products LLP (India). All trademarks belong to their respective owners."
    />
  );
}
