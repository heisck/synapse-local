import "katex/dist/katex.min.css";
import type { Metadata } from "next";
import "./globals.css";
import { THEME_BOOT_SCRIPT } from "@/lib/theme/app-theme";

export const metadata: Metadata = {
  title: "Synapse",
  // Also how a launcher tells this app apart from anything else on a port (scripts/start-synapse-app.mjs).
  applicationName: "Synapse Local",
  description: "Local-first voice learning workspace",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The theme class is set before paint by the boot script, so the server and browser markup differ on purpose.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">{children}</body>
    </html>
  );
}
