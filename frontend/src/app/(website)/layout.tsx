import type { Metadata } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import "./balark.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { ThemeProvider } from "@/components/theme_provider";
import { configuredWebsiteOrigin } from "@/lib/website-origin";
import NextTopLoader from "nextjs-toploader";

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-balark",
  display: "swap",
});

export function generateMetadata(): Metadata {
  const origin = configuredWebsiteOrigin();
  return {
    ...(origin && { metadataBase: new URL(origin) }),
    icons: { icon: "/brand/balark.svg" },
  };
}

export default function WebsiteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={geist.variable} suppressHydrationWarning>
      <body>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <NextTopLoader showSpinner={false} showForHashAnchor={false} />
          <div className="balark-site">
            <Header />
            <main id="main-content" tabIndex={-1}>
              {children}
            </main>
            <Footer />
          </div>
        </ThemeProvider>
      </body>
    </html>
  );
}
