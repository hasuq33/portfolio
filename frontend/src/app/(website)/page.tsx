import type { Metadata } from "next";
import { HomeHero } from "@/components/website/home/HomeHero";
import {
  BusinessProblemExplorer,
  CompanyPerspective,
  ContactCTA,
  EngineeringApproach,
  EngineeringCapabilities,
  NovaAppsShowcase,
} from "@/components/website/home/HomeSections";
import { EngineeringJournal } from "@/components/website/home/EngineeringJournal";
import { configuredWebsiteOrigin } from "@/lib/website-origin";
import "./balark-home.css";

const title = "Balark Technologies | Odoo, AI & Web Software Solutions";
const description =
  "Explore Nova Apps, Odoo development, AI integrations and Next.js solutions from Balark Technologies. Software built around practical business needs.";

export const revalidate = 300;

export function generateMetadata(): Metadata {
  const origin = configuredWebsiteOrigin();
  const image = origin ? origin + "/brand/social" : undefined;
  return {
    title,
    description,
    ...(origin && { alternates: { canonical: origin + "/" } }),
    openGraph: {
      title,
      description,
      siteName: "Balark Technologies",
      type: "website",
      url: origin ? origin + "/" : undefined,
      ...(image && {
        images: [
          { url: image, alt: "Balark Technologies", width: 1200, height: 630 },
        ],
      }),
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title,
      description,
      ...(image && { images: [image] }),
    },
  };
}

function HomeStructuredData() {
  const origin = configuredWebsiteOrigin();
  const name = "Balark Technologies";
  const organizationId = origin ? origin + "/#organization" : "#organization";
  const website = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": organizationId,
        name,
        ...(origin && {
          url: origin + "/",
          logo: origin + "/brand/balark.svg",
        }),
      },
      {
        "@type": "WebSite",
        name,
        ...(origin && { url: origin + "/" }),
        publisher: { "@id": organizationId },
      },
    ],
  };
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(website).replace(/</g, "\\u003c"),
      }}
    />
  );
}

export default function Home() {
  return (
    <div className="bt-home">
      <HomeStructuredData />
      <HomeHero />
      <BusinessProblemExplorer />
      <NovaAppsShowcase />
      <EngineeringCapabilities />
      <EngineeringApproach />
      <CompanyPerspective />
      <EngineeringJournal />
      <ContactCTA />
    </div>
  );
}
