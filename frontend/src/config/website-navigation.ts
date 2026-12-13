import { novaProducts } from "./nova-products";

interface WebsiteLink {
  label: string;
  href: string;
}

interface WebsiteRoute extends WebsiteLink {
  enabled: boolean;
  fallback?: string;
}

export const websiteRoutes = {
  home: "/",
  novaApps: "/#nova-apps",
  products: "/#products",
  contact: "/contactus",
  news: "/blog",
  journalIndex: "/blogs",
  workspace: "/web",
  about: {
    label: "About Us",
    href: "/about-us",
    enabled: false,
    fallback: "/#about-balark",
  },
  support: {
    label: "Support Request",
    href: "/support-request",
    enabled: false,
  },
  privacy: { label: "Privacy Policy", href: "/privacy-policy", enabled: false },
  terms: {
    label: "Terms & Conditions",
    href: "/terms-and-conditions",
    enabled: false,
  },
} satisfies Record<string, string | WebsiteRoute>;

export function liveWebsiteLinks(routes: WebsiteRoute[]): WebsiteLink[] {
  return routes.flatMap(({ label, enabled, href, fallback }) =>
    enabled ? [{ label, href }] : fallback ? [{ label, href: fallback }] : [],
  );
}

export const companyLinks = liveWebsiteLinks([
  websiteRoutes.about,
  { label: "News", href: websiteRoutes.news, enabled: true },
  websiteRoutes.support,
]);

interface ProductIndustry {
  id: string;
  label: string;
  productIds: string[];
}

const productIndustries: ProductIndustry[] = [
  {
    id: "retail",
    label: "Retail & eCommerce",
    productIds: ["nova-exchange-return"],
  },
  { id: "manufacturing", label: "Manufacturing", productIds: [] },
  { id: "distribution", label: "Wholesale & Distribution", productIds: [] },
  { id: "services", label: "Professional Services", productIds: [] },
  {
    id: "productivity",
    label: "Cross-Industry / Business Productivity",
    productIds: ["nova-1623"],
  },
];

export const websiteProductMenu = productIndustries.flatMap(
  ({ id, label, productIds }) => {
    const products = novaProducts.filter((product) =>
      productIds.includes(product.id),
    );
    return products.length ? [{ id, label, products }] : [];
  },
);

export const socialLinks: WebsiteLink[] = [];
