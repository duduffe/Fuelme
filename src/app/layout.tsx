import type { Metadata, Viewport } from "next";
import { withBase } from "@/basePath";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fuelme",
  description: "Nutrition & logistique triathlon",
  appleWebApp: { capable: true, title: "Fuelme", statusBarStyle: "default" },
  icons: { icon: withBase("/icon.svg"), apple: withBase("/icon.svg") },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body className="min-h-dvh antialiased">
        <main className="mx-auto w-full max-w-2xl px-4 py-4">{children}</main>
      </body>
    </html>
  );
}
