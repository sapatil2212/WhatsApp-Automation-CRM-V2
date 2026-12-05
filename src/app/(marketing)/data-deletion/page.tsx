"use client";

import { MessageCircle, Trash2 } from "lucide-react";
import { LegalContact, LegalList, LegalP, LegalPage, type LegalSection } from "@/components/marketing/legal-page";

const SECTIONS: LegalSection[] = [
  {
    id: "how-to",
    title: "How to request data deletion",
    content: (
      <LegalList
        ordered
        items={[
          "Log in to your account on the ChatNexGen platform.",
          "Go to your Account Settings.",
          "Click on Delete Account or request account deletion.",
          "You can also contact our support team to request deletion of your data.",
        ]}
      />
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
        <LegalP>Once we receive your request, your data will be permanently deleted from our system within 7 working days.</LegalP>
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
      meta="ChatNexGen Platform Guidelines"
      numbered={false}
      sections={SECTIONS}
      intro={
        <>
          If you want to delete your personal data from the ChatNexGen platform, operated by <strong className="font-semibold text-[var(--m-text-heading)]">Brightwave Digital Products LLP</strong>, you can request data deletion using the steps below.
        </>
      }
      footnote="ChatNexGen is operated by Brightwave Digital Products LLP (India). All trademarks belong to their respective owners."
    />
  );
}
