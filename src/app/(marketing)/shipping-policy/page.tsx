"use client";

import { Truck } from "lucide-react";
import { LegalContact, LegalLink, LegalList, LegalP, LegalPage, type LegalSection } from "@/components/marketing/legal-page";

const SECTIONS: LegalSection[] = [
  {
    id: "no-physical-goods",
    title: "No Physical Shipping",
    content: (
      <LegalP>
        ChatNexGen is online software (SaaS). We do not sell or ship any physical goods, so no courier, shipping charges or delivery address are involved. Everything you buy from us is delivered electronically to the email address and account you sign up with.
      </LegalP>
    ),
  },
  {
    id: "subscription-delivery",
    title: "Delivery of Subscriptions",
    content: (
      <>
        <LegalP>Your plan is delivered as online access to your ChatNexGen workspace.</LegalP>
        <LegalList
          items={[
            <><strong className="font-semibold text-[var(--m-text-heading)]">Self-Managed plan:</strong> your workspace is activated immediately after the payment succeeds. You can log in and start setting it up straight away.</>,
            <><strong className="font-semibold text-[var(--m-text-heading)]">Fully Managed plan:</strong> your workspace is activated immediately after payment, and our team contacts you within 1 business day to start the done-for-you setup.</>,
            <><strong className="font-semibold text-[var(--m-text-heading)]">Custom plans:</strong> delivered on the timeline agreed in your written quote.</>,
            "A payment confirmation and invoice are sent to your registered email address after every successful payment, including renewals.",
          ]}
        />
      </>
    ),
  },
  {
    id: "whatsapp-setup",
    title: "WhatsApp Business API Setup",
    content: (
      <>
        <LegalP>
          Sending messages needs a WhatsApp Business account approved by Meta. Business verification, display name approval and message template approval are done by Meta, not by us, and usually take 1 to 7 business days. You keep full access to your workspace while Meta reviews your account.
        </LegalP>
        <LegalP>A delay caused by Meta&apos;s review is not a failure to deliver, but we will help you through each step.</LegalP>
      </>
    ),
  },
  {
    id: "delivery-issues",
    title: "If Your Access Is Not Delivered",
    content: (
      <>
        <LegalP>If your payment went through but your workspace is not active within 24 hours, write to us with your registered email and payment reference.</LegalP>
        <LegalList
          items={[
            "We will activate your access or fix the problem within 2 business days.",
            <>If we cannot deliver the service you paid for, you get a full refund under our <LegalLink href="/refund-policy">Refund Policy</LegalLink>.</>,
          ]}
        />
      </>
    ),
  },
  {
    id: "service-area",
    title: "Service Area",
    content: <LegalP>ChatNexGen is available online to businesses in India. Prices are in Indian Rupees (INR), and any applicable taxes are shown at checkout before you pay.</LegalP>,
  },
  {
    id: "contact",
    title: "Contact Us",
    content: (
      <>
        <LegalP>For any question about delivery or activation of your account, contact us:</LegalP>
        <LegalContact team="Billing & Customer Success Team" />
      </>
    ),
  },
];

export default function ShippingPolicyPage() {
  return (
    <LegalPage
      icon={Truck}
      badge="Shipping & delivery"
      title="Shipping & Delivery Policy"
      meta="Last updated: December 2026"
      sections={SECTIONS}
      intro={
        <>
          This policy explains how <strong className="font-semibold text-[var(--m-text-heading)]">Brightwave Digital Products LLP</strong>, the operator of ChatNexGen, delivers the subscriptions and services you pay for.
        </>
      }
    />
  );
}
