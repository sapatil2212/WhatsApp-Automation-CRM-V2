import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: "Your queue status",
  // A patient's private link: never indexed, never sent as a referrer.
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function PatientQueueLayout({ children }: { children: React.ReactNode }) {
  return children;
}
