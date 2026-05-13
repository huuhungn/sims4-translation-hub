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
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} font-sans flex h-screen antialiased overflow-hidden bg-background text-foreground`}>
        <Sidebar />
        <main className="relative isolate w-full flex-1 overflow-y-auto transition-all duration-300">
          {children}
        </main>
      </body>
    </html>
  );
}
