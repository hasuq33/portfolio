import { ImageResponse } from "next/og";

export const dynamic = "force-static";

export function GET() {
  return new ImageResponse(
    <div
      style={{
        background: "#0d0d0d",
        color: "#f5f5f5",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        width: "100%",
        height: "100%",
      }}
    >
      <div
        style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 26 }}
      >
        <svg width="42" height="42" viewBox="0 0 32 32">
          <rect width="32" height="32" rx="7" fill="#f5f5f5" />
          <path
            d="M7 23h4.5l7-14H14L7 23Zm7 0h4.5l5-10H19l-5 10Zm7 0h4.5l2-4H23l-2 4Z"
            fill="#0d0d0d"
          />
        </svg>
        Balark Technologies
      </div>
      <div
        style={{
          display: "flex",
          maxWidth: 930,
          fontSize: 76,
          letterSpacing: -4,
          lineHeight: 1.05,
        }}
      >
        Better software begins with understanding your business.
      </div>
      <div
        style={{
          display: "flex",
          borderTop: "1px solid #555555",
          paddingTop: 24,
          fontSize: 23,
          color: "#d4d4d4",
        }}
      >
        Odoo · Nova Apps · AI &amp; automation · Next.js · Technical SEO
      </div>
    </div>,
    { width: 1200, height: 630 },
  );
}
