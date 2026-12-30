import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ThemeProvider } from "@/components/theme_provider";
import NextTopLoader from "nextjs-toploader";
import "./global.css"
import { AccountBoundary, UserProvider } from "@/context/UserContext";
import { ViewSearchProvider } from "@/context/ViewSearchContext";
import { DiscussProvider } from "@/context/DiscussContext";
import { Poppins } from "next/font/google";

const poppins = Poppins({
  weight: ['400', '700'], 
  subsets: ['latin'], 
  variable: '--font-poppins', 
  display: 'swap',
})

export default async function PortalLayout({children,}: {children: React.ReactNode;}) {
 const cookieStore = await cookies(); 
 const token = cookieStore.get("access_token") ?? cookieStore.get("refresh_token");

  if (!token) {
    redirect("/web/login");
  }

  return (
    <html lang="en" suppressHydrationWarning={true} className={`dark ${poppins.variable}`}>
      <body className="overflow-hidden">
        <ThemeProvider
            attribute="class"
            defaultTheme="light"
            enableSystem
            disableTransitionOnChange
          >
            <NextTopLoader showSpinner={false} />
            <UserProvider>
              <ViewSearchProvider>
                <DiscussProvider>
                <main className="h-screen overflow-hidden bg-gradient-to-br from-background via-muted/40 to-background">
                <AccountBoundary>{children}</AccountBoundary>
                
                </main>
                </DiscussProvider>
              </ViewSearchProvider>
            </UserProvider>
          </ThemeProvider>
      </body>
    </html>
  );
}
