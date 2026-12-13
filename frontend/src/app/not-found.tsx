import { websiteRoutes } from "@/config/website-navigation";

export default function NotFound() {
  // The root fallback is included in the public route. Keep its styles self-contained.
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          colorScheme: "light dark",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <main
          style={{
            display: "grid",
            minHeight: "100svh",
            placeContent: "center",
            textAlign: "center",
            padding: "1rem",
            boxSizing: "border-box",
          }}
        >
          <h1>Page not found</h1>
          <a
            href={websiteRoutes.home}
            style={{ color: "inherit", textUnderlineOffset: "0.22em" }}
          >
            Go to the homepage
          </a>
        </main>
      </body>
    </html>
  );
}
