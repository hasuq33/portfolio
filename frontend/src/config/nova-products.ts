export interface NovaProduct {
  id: string;
  name: string;
  status: "Product preview" | "In development" | "Available";
  summary: string;
  description: string;
  illustration: "returns" | "editor";
  marketplaceUrl?: `https://apps.odoo.com/${string}`;
}

export const novaProducts: NovaProduct[] = [
  {
    id: "nova-exchange-return",
    name: "Nova Exchange & Return",
    status: "Product preview",
    summary:
      "The sale is complete. The customer wants to return or exchange a product. What happens next shouldn’t become a complicated manual process.",
    description:
      "Nova Exchange & Return is designed to bring customer requests, approvals, inspections and return operations into a structured Odoo workflow.",
    illustration: "returns",
  },
  {
    id: "nova-1623",
    name: "Nova 1623",
    status: "In development",
    summary:
      "Your business website should not be limited by the tools you use to build it.",
    description:
      "Nova 1623 is an advanced website editing project for Odoo, designed to give businesses greater creative freedom and control over their digital experience.",
    illustration: "editor",
  },
];
