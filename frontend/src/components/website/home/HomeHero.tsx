import {
  ArrowDown,
  ArrowUpRight,
  Blocks,
  Box,
  Building2,
  Globe2,
  Network,
  Workflow,
} from "lucide-react";
import { websiteRoutes } from "@/config/website-navigation";

const modules = [
  {
    id: "erp",
    label: "ERP",
    icon: Blocks,
    path: "M24 22 V33 Q24 37 29 37 H44 Q50 37 50 43 V50",
    description:
      "Extend existing business processes without replacing the entire system.",
  },
  {
    id: "website",
    label: "Website",
    icon: Globe2,
    path: "M76 22 V33 Q76 37 71 37 H56 Q50 37 50 43 V50",
    description:
      "Create digital experiences that help customers discover and contact your business.",
  },
  {
    id: "automation",
    label: "Automation",
    icon: Workflow,
    path: "M24 78 V67 Q24 63 29 63 H44 Q50 63 50 57 V50",
    description:
      "Reduce repetitive work through carefully designed workflows and AI integrations.",
  },
  {
    id: "tools",
    label: "Software tools",
    icon: Box,
    path: "M76 78 V67 Q76 63 71 63 H56 Q50 63 50 57 V50",
    description:
      "Solve specific business problems through focused Nova applications.",
  },
] as const;

function BusinessSystemDiagram() {
  return (
    <figure className="bt-system">
      <div className="bt-system__heading">
        <Network size={17} aria-hidden="true" /> Business system
      </div>
      <fieldset className="bt-system__field">
        <legend className="sr-only">
          Explore the systems connected to your business
        </legend>
        <div className="bt-system__map">
          <svg
            className="bt-system__connections"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            fill="none"
            aria-hidden="true"
          >
            {modules.map((module) => (
              <g key={module.id} data-connection={module.id}>
                <path d={module.path} vectorEffect="non-scaling-stroke" />
                <path
                  className="bt-system__pulse"
                  d={module.path}
                  pathLength={100}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            ))}
          </svg>
          <div className="bt-system__core">
            <Building2 size={20} aria-hidden="true" /> Your business
          </div>
          {modules.map(({ id, label, icon: Icon }) => (
            <label key={id} className="bt-system__node" data-module={id}>
              <input
                className="sr-only"
                type="radio"
                name="balark-system"
                defaultChecked={id === "erp"}
                aria-describedby={"system-description-" + id}
              />
              <Icon size={20} aria-hidden="true" />
              <span>{label}</span>
              <ArrowUpRight
                className="bt-system__node-arrow"
                size={14}
                aria-hidden="true"
              />
            </label>
          ))}
        </div>
      </fieldset>
      <figcaption className="bt-system__caption">
        {modules.map(({ id, label, description }) => (
          <div key={id} data-description={id}>
            <strong>{label}</strong>
            <p id={"system-description-" + id}>{description}</p>
          </div>
        ))}
      </figcaption>
    </figure>
  );
}

export function HomeHero() {
  return (
    <section className="bt-hero bt-wrap bt-grid" aria-labelledby="hero-title">
      <div className="bt-hero__copy">
        <p className="bt-eyebrow">Software built around business</p>
        <h1 id="hero-title">
          Better software begins with <span>understanding your business.</span>
        </h1>
        <p className="bt-hero__lead">
          Your ERP should fit your operations. Your website should bring you
          opportunities. And your people should spend less time on repetitive
          work.
        </p>
        <p className="bt-hero__intro">
          At Balark Technologies, we build software products and technology
          solutions around these practical business needs.
        </p>
        <div className="bt-actions">
          <a
            className="bt-button bt-button--primary"
            href={websiteRoutes.contact}
          >
            Discuss your requirements{" "}
            <ArrowUpRight size={17} aria-hidden="true" />
          </a>
          <a className="bt-button bt-button--outline" href="#nova-apps">
            Explore Nova Apps <ArrowDown size={16} aria-hidden="true" />
          </a>
        </div>
      </div>
      <BusinessSystemDiagram />
    </section>
  );
}
