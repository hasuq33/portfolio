import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Database,
  GitBranch,
  ScanLine,
  UserCheck,
} from "lucide-react";
import {
  businessScenarios,
  engineeringCapabilities,
  engineeringSteps,
  type EngineeringCapability,
} from "@/config/home-content";
import { novaProducts } from "@/config/nova-products";
import { websiteRoutes } from "@/config/website-navigation";
import {
  EditorIllustration,
  Flow,
  OdooIllustration,
  ReturnsIllustration,
  SearchIllustration,
  SystemProgression,
  WebIllustration,
} from "./HomeIllustrations";

export function HomeTextLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <a className="bt-text-link" href={href}>
      {children}
      <ArrowUpRight size={17} aria-hidden="true" />
    </a>
  );
}

export function BusinessProblemExplorer() {
  return (
    <section
      id="business-problems"
      className="bt-section bt-wrap"
      aria-labelledby="problems-title"
    >
      <div className="bt-section-head bt-grid">
        <h2 id="problems-title">What would you like to improve?</h2>
        <p>
          You don’t need to know which technology to choose. Start with the
          business challenge you’re trying to solve.
        </p>
      </div>
      <div className="bt-scenarios">
        {businessScenarios.map((scenario, index) => (
          <details
            key={scenario.id}
            className="bt-scenario"
            name="balark-business-scenario"
            open={index === 0}
          >
            <summary>
              <span>{scenario.question}</span>
              <ArrowRight
                className="bt-scenario__forward"
                size={19}
                aria-hidden="true"
              />
              <ChevronDown
                className="bt-scenario__expand"
                size={18}
                aria-hidden="true"
              />
            </summary>
            <div className="bt-scenario__body">
              <h3>{scenario.focus}</h3>
              <p>{scenario.description}</p>
              <Flow steps={scenario.workflow} />
              <HomeTextLink href={scenario.href}>
                {scenario.action}
              </HomeTextLink>
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

export function NovaAppsShowcase() {
  return (
    <section
      id="nova-apps"
      className="bt-section bt-nova"
      aria-labelledby="nova-title"
    >
      <div className="bt-wrap">
        <p className="bt-eyebrow">Our software products</p>
        <div className="bt-section-head bt-grid">
          <h2 id="nova-title">Some problems deserve their own software.</h2>
          <p>
            Nova Apps is where we turn specific business challenges into focused
            software products. We start with Odoo applications and practical
            tools, building each product around a clear purpose.
          </p>
        </div>
        <div id="products" className="bt-products">
          {novaProducts.map((product) => {
            const Illustration =
              product.illustration === "returns"
                ? ReturnsIllustration
                : EditorIllustration;
            return (
              <article
                id={product.id}
                key={product.id}
                className="bt-product bt-grid"
              >
                <div className="bt-product__copy">
                  <p className="bt-product__state">{product.status}</p>
                  <h3>{product.name}</h3>
                  <p className="bt-product__lead">{product.summary}</p>
                  <p>{product.description}</p>
                  {product.status === "Available" && product.marketplaceUrl && (
                    <HomeTextLink href={product.marketplaceUrl}>
                      View {product.name} on Odoo Apps
                    </HomeTextLink>
                  )}
                </div>
                <Illustration />
              </article>
            );
          })}
        </div>
        <p className="bt-nova__outlook">
          Odoo applications today. More platforms, intelligent tools and new
          possibilities tomorrow.
        </p>
      </div>
    </section>
  );
}

const capabilityArt = {
  odoo: OdooIllustration,
  ai: () => (
    <figure className="bt-capability-art bt-ai-art">
      <Flow
        steps={[
          "Business information",
          "AI processing",
          "Relevant output",
          "Human review",
        ]}
        icons={[Database, GitBranch, ScanLine, UserCheck]}
        stacked
      />
    </figure>
  ),
  web: WebIllustration,
  search: SearchIllustration,
} satisfies Record<EngineeringCapability["id"], React.ComponentType>;

export function EngineeringCapabilities() {
  return (
    <section className="bt-section bt-wrap" aria-labelledby="engineering-title">
      <p className="bt-eyebrow">What we work with</p>
      <div className="bt-section-head bt-grid">
        <h2 id="engineering-title">
          The right technology depends on the problem.
        </h2>
        <p>
          We don’t believe every business needs the same software, the same
          platform or an AI-powered solution. We choose the technology according
          to what your business actually needs.
        </p>
      </div>
      <div className="bt-capabilities bt-grid">
        {engineeringCapabilities.map((capability) => {
          const Illustration = capabilityArt[capability.id];
          return (
            <article
              className="bt-capability"
              data-capability={capability.id}
              key={capability.id}
            >
              <p className="bt-eyebrow">{capability.label}</p>
              <h3>{capability.title}</h3>
              <p className="bt-capability__description">
                {capability.description}
              </p>
              <Illustration />
              <ul className="bt-offerings">
                {capability.offerings.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              {capability.research && (
                <div className="bt-research">
                  <h4>Research and exploration</h4>
                  <ul className="bt-offerings">
                    {capability.research.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              <HomeTextLink href={websiteRoutes.contact}>
                {capability.action}
              </HomeTextLink>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function EngineeringApproach() {
  return (
    <section
      className="bt-section bt-approach"
      aria-labelledby="approach-title"
    >
      <div className="bt-wrap bt-grid">
        <div className="bt-approach__intro">
          <p className="bt-eyebrow">How we think</p>
          <h2 id="approach-title">
            The best solution isn’t always the most complicated one.
          </h2>
          <p className="bt-deck">
            Before writing code, we want to understand what you’re trying to
            achieve, what already works and what is getting in the way.
          </p>
        </div>
        <ol className="bt-approach__steps">
          {engineeringSteps.map((step, index) => (
            <li key={step.title}>
              <span className="bt-step-number" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <div>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function CompanyPerspective() {
  return (
    <section
      id="about-balark"
      className="bt-section bt-wrap bt-grid bt-perspective"
      aria-labelledby="about-title"
    >
      <div className="bt-perspective__copy">
        <p className="bt-eyebrow">About Balark</p>
        <h2 id="about-title">We’re building for the long run.</h2>
        <p className="bt-perspective__lead">
          Balark Technologies begins with a simple belief: useful software comes
          from understanding real problems and having the patience to solve them
          properly.
        </p>
        <p>
          We’re building focused applications today while exploring how
          artificial intelligence and modern engineering can shape the business
          systems of tomorrow.
        </p>
        <p>
          Our ambition is to grow beyond individual applications into an
          independent, intelligent software ecosystem. That journey starts with
          building products people can genuinely rely on.
        </p>
        {websiteRoutes.about.enabled && (
          <HomeTextLink href={websiteRoutes.about.href}>
            Discover our story
          </HomeTextLink>
        )}
      </div>
      <SystemProgression />
    </section>
  );
}

export function ContactCTA() {
  return (
    <section className="bt-section bt-contact" aria-labelledby="contact-title">
      <div className="bt-wrap bt-grid">
        <div className="bt-contact__heading">
          <p className="bt-eyebrow">Start a conversation</p>
          <h2 id="contact-title">Tell us what you’re trying to make better.</h2>
        </div>
        <div className="bt-contact__copy">
          <p>
            Whether it’s an Odoo workflow, a new website, a repetitive business
            process or an idea for intelligent software, we’d like to understand
            what you’re working on.
          </p>
          <p>
            You don’t need a complete technical specification to start a
            conversation.
          </p>
          <a
            className="bt-button bt-button--inverse"
            href={websiteRoutes.contact}
          >
            Discuss your requirements{" "}
            <ArrowUpRight size={17} aria-hidden="true" />
          </a>
          {websiteRoutes.support.enabled && (
            <div className="bt-contact__support">
              <h3>Already using a Nova application?</h3>
              <p>
                For questions about installation, configuration or technical
                issues, visit our product support section.
              </p>
              <HomeTextLink href={websiteRoutes.support.href}>
                Request product support
              </HomeTextLink>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
