import type { Metadata } from "next";
import type { ReactNode } from "react";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({ title: "Shipping & Delivery Policy", description: "How and when ChatNexGen subscriptions and services are delivered after payment.", path: "/shipping-policy" });

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
