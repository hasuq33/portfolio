import { websiteRoutes } from "./website-navigation";

export interface BusinessScenario {
  id: string;
  question: string;
  focus: string;
  description: string;
  action: string;
  href: string;
  workflow: readonly [string, string, string];
}

export const businessScenarios: BusinessScenario[] = [
  {
    id: "odoo",
    question: "My Odoo doesn’t fit the way my business works.",
    focus: "Odoo development",
    description:
      "Every business has its own processes. When standard ERP functionality falls short, we can explore custom modules, integrations and workflows that fit your operations.",
    action: "Discuss your Odoo requirements",
    href: websiteRoutes.contact,
    workflow: ["Existing Odoo", "Business requirement", "Custom extension"],
  },
  {
    id: "automation",
    question: "My team spends too much time on repetitive tasks.",
    focus: "AI and automation",
    description:
      "From searching business information to processing routine requests, repetitive work can slow down an entire team. We explore where automation and AI can help, while keeping people in control of important decisions.",
    action: "Explore automation opportunities",
    href: websiteRoutes.contact,
    workflow: ["Manual task", "Intelligent workflow", "Human review"],
  },
  {
    id: "website",
    question: "My website isn’t bringing enough business opportunities.",
    focus: "Next.js and SEO",
    description:
      "A website needs to load quickly, communicate clearly, appear in relevant searches and make it easy for potential customers to take the next step.",
    action: "Discuss your website",
    href: websiteRoutes.contact,
    workflow: ["Search discovery", "Website experience", "Customer enquiry"],
  },
  {
    id: "nova",
    question: "I need an application that solves a specific business problem.",
    focus: "Nova Apps",
    description:
      "Not every requirement needs a custom software project. Nova Apps focuses on purpose-built applications that address specific operational and productivity challenges.",
    action: "Explore Nova Apps",
    href: "#nova-apps",
    workflow: [
      "Business challenge",
      "Focused application",
      "Simplified workflow",
    ],
  },
];

export interface EngineeringCapability {
  id: "odoo" | "ai" | "web" | "search";
  label: string;
  title: string;
  description: string;
  offerings: string[];
  research?: string[];
  action: string;
}

export const engineeringCapabilities: EngineeringCapability[] = [
  {
    id: "odoo",
    label: "Odoo services",
    title: "Make your ERP work your way.",
    description:
      "Extend Odoo around your operational requirements through custom development, specialized applications, workflow improvements and system integrations.",
    offerings: [
      "Custom module development",
      "Business workflow customization",
      "Third-party integrations",
      "Website and eCommerce extensions",
      "Technical improvements",
    ],
    action: "Discuss your Odoo project",
  },
  {
    id: "ai",
    label: "Artificial intelligence",
    title: "Use intelligence where it makes a difference.",
    description:
      "We explore practical integrations that help businesses work with information, automate routine operations and assist people in making decisions.",
    offerings: [
      "AI integration",
      "Business process automation",
      "Knowledge assistants",
    ],
    research: ["Intelligent workflow prototypes", "Language model research"],
    action: "Discuss an AI requirement",
  },
  {
    id: "web",
    label: "Next.js solutions",
    title: "Build beyond the limitations of a template.",
    description:
      "When your business needs a website, customer portal or custom web application, modern web technologies provide the flexibility to create an experience around your actual requirements.",
    offerings: [
      "Business websites",
      "Custom web applications",
      "Customer portals",
      "Responsive interfaces",
      "Backend and API integrations",
    ],
    action: "Discuss your web application",
  },
  {
    id: "search",
    label: "SEO and search technology",
    title: "Be found for what your business actually does.",
    description:
      "Search visibility begins with a technically sound website, clear information and content that answers genuine customer questions. We focus on building websites that are accessible, discoverable and useful.",
    offerings: [
      "Technical SEO",
      "Website performance",
      "Search-friendly architecture",
      "Structured data",
      "Content discoverability",
    ],
    action: "Discuss website improvements",
  },
];

export const engineeringSteps = [
  {
    title: "Understand the business",
    description:
      "Identify the actual problem, existing workflows and expected outcomes.",
  },
  {
    title: "Choose the simplest approach",
    description:
      "Determine whether an existing application, an integration or custom software makes the most sense.",
  },
  {
    title: "Build with purpose",
    description:
      "Develop around the agreed requirements with attention to usability, security, maintainability and performance.",
  },
  {
    title: "Improve through feedback",
    description:
      "Learn from real usage and improve the software where it brings meaningful value.",
  },
];
