import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Learning memory — Sight-Line',
  description: 'Visualize saved scan memories and how they connect.',
};

export default function MemoryLayout({ children }: { children: React.ReactNode }) {
  return children;
}
