import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { Sidebar } from '@/components/Sidebar';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

export const metadata: Metadata = {
  title: 'Sims 4 Translation Hub',
  description: 'AI-assisted collaborative translation management.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${inter.variable} font-sans flex h-screen bg-[#FAFAFA] text-zinc-900 antialiased selection:bg-blue-200 selection:text-blue-900 overflow-hidden`}>
        <Sidebar />
        <main className="flex-1 overflow-y-auto relative isolate w-full">
          {/* Subtle noise texture overlay for a premium SaaS feel */}
          <div className="absolute inset-0 bg-[url('https://grainy-gradients.vercel.app/noise.svg')] opacity-[0.15] pointer-events-none mix-blend-overlay"></div>
          {children}
        </main>
      </body>
    </html>
  );
}
