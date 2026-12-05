import type { ReactNode } from "react";
import { notFound } from "next/navigation";

import { SEGMENTS } from "@/lib/business/terminology";

/**
 * `[businessSegment]` sits at the top level, so without this guard every
 * unknown URL (/shipping-policy, /typo) matched it and redirected to the
 * dashboard with a 200. Only real business segments get through; anything
 * else is a proper 404.
 */
export default async function BusinessSegmentLayout({ children, params }: { children: ReactNode; params: Promise<{ businessSegment: string }> }) {
  const { businessSegment } = await params;
  if (!Object.hasOwn(SEGMENTS, businessSegment)) notFound();
  return children;
}
