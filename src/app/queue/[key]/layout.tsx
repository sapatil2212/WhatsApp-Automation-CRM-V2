import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Live queue',
  // A clinic's private screen link: never indexed, never sent as a referrer.
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function QueueScreenLayout({ children }: { children: React.ReactNode }) {
  return children;
}
