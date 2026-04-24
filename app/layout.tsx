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
        <main className="relative isolate w-full flex-1 overflow-y-auto transition-all duration-300">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-40"
            style={{
              backgroundImage: [
                'radial-gradient(circle at 20% 20%, rgba(59, 130, 246, 0.06), transparent 22%)',
                'radial-gradient(circle at 80% 15%, rgba(99, 102, 241, 0.05), transparent 18%)',
                'radial-gradient(circle at 50% 80%, rgba(16, 185, 129, 0.04), transparent 22%)',
                'linear-gradient(to bottom right, rgba(255,255,255,0.03), rgba(0,0,0,0.02))',
              ].join(', '),
            }}
          />
          {children}
        </main>
      </body>
    </html>
  );
}
