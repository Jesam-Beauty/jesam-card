import './globals.css';
import { AuthProvider } from '@/lib/auth';
import { Footer } from '@/components/ui';

export const metadata = {
  title: 'Jesam Gift Card',
  description: 'Buy, gift and top up your Jesam Beauty gift card.',
};
export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#0E0D0C' };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Jost:wght@400;500&display=swap" rel="stylesheet" />
        <link rel="icon" href="/emblem-black.png" />
      </head>
      <body>
        <AuthProvider>{children}<Footer /></AuthProvider>
      </body>
    </html>
  );
}
