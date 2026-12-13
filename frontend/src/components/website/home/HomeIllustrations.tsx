import {
  ArrowRight,
  Boxes,
  Braces,
  Check,
  ClipboardCheck,
  FileText,
  Globe2,
  Layers3,
  LayoutTemplate,
  PackageCheck,
  ScanLine,
  Search,
  PanelsTopLeft,
  Smartphone,
  SquareMousePointer,
  type LucideIcon,
} from "lucide-react";

export function Flow({
  steps,
  icons,
  stacked = false,
}: {
  steps: readonly string[];
  icons?: readonly LucideIcon[];
  stacked?: boolean;
}) {
  return (
    <ol
      className={stacked ? "bt-flow bt-flow--stacked" : "bt-flow"}
      aria-label="Workflow"
    >
      {steps.map((step, index) => {
        const Icon = icons?.[index];
        return (
          <li key={step}>
            {index > 0 && (
              <ArrowRight
                className="bt-flow__arrow"
                size={16}
                aria-hidden="true"
              />
            )}
            {Icon && <Icon size={19} aria-hidden="true" />}
            <span>{step}</span>
          </li>
        );
      })}
    </ol>
  );
}

function WindowBar({ children }: { children: string }) {
  return (
    <div className="bt-window-bar">
      <span aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {children}
    </div>
  );
}

export function ReturnsIllustration() {
  return (
    <figure className="bt-product-visual bt-return-art">
      <div className="bt-return-art__window">
        <WindowBar>Returns workflow</WindowBar>
        <div className="bt-return-art__body">
          <Flow
            steps={["Return request", "Approval", "Inspection", "Resolution"]}
            icons={[FileText, ClipboardCheck, ScanLine, PackageCheck]}
          />
        </div>
      </div>
      <figcaption>Conceptual return workflow</figcaption>
    </figure>
  );
}

export function EditorIllustration() {
  return (
    <figure className="bt-product-visual bt-editor-art">
      <div className="bt-editor-art__window" aria-hidden="true">
        <WindowBar>Website editor</WindowBar>
        <div className="bt-editor-art__body">
          <div className="bt-editor-art__layers">
            <strong>
              <Layers3 size={15} /> Structure
            </strong>
            <span>Header</span>
            <span className="bt-editor-art__selected">
              <LayoutTemplate size={14} /> Content
            </span>
            <span>Footer</span>
          </div>
          <div className="bt-editor-art__stage">
            <div className="bt-editor-art__canvas">
              <div className="bt-editor-art__skeleton-head">
                <i />
                <i />
                <i />
              </div>
              <div className="bt-editor-art__selection">
                <div className="bt-editor-art__type">
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
                <div className="bt-editor-art__picture">
                  <span />
                  <span />
                </div>
                <b />
                <b />
                <b />
                <b />
              </div>
              <div className="bt-editor-art__skeleton-grid">
                <i />
                <i />
                <i />
              </div>
            </div>
            <SquareMousePointer size={21} className="bt-editor-art__cursor" />
          </div>
        </div>
      </div>
      <figcaption>Conceptual editor illustration</figcaption>
    </figure>
  );
}

export function OdooIllustration() {
  return (
    <figure
      className="bt-capability-art bt-erp-art"
      aria-label="Odoo architecture connecting CRM, Sales, Inventory and custom extensions"
    >
      <div className="bt-erp-art__modules" aria-hidden="true">
        <span>CRM</span>
        <span>Sales</span>
        <span>Inventory</span>
      </div>
      <div className="bt-erp-art__base" aria-hidden="true">
        <Boxes size={19} /> Odoo
      </div>
      <div className="bt-erp-art__extension" aria-hidden="true">
        <Braces size={19} /> Custom extensions
      </div>
    </figure>
  );
}

export function WebIllustration() {
  return (
    <figure
      className="bt-capability-art bt-web-art"
      aria-label="A website layout adapting from desktop to mobile"
    >
      <div className="bt-web-art__browser" aria-hidden="true">
        <WindowBar>Desktop</WindowBar>
        <div>
          <span />
          <span />
          <span />
          <span />
        </div>
      </div>
      <div className="bt-web-art__phone" aria-hidden="true">
        <Smartphone size={16} />
        <span />
        <span />
        <span />
      </div>
    </figure>
  );
}

export function SearchIllustration() {
  return (
    <figure
      className="bt-capability-art bt-search-art"
      aria-label="Search query leads to a relevant page and a business enquiry"
    >
      <div aria-hidden="true">
        <Search size={18} /> Search query
      </div>
      <span aria-hidden="true">
        <FileText size={17} /> Relevant page
      </span>
      <span aria-hidden="true">
        <Check size={17} /> Business enquiry
      </span>
    </figure>
  );
}

export function SystemProgression() {
  return (
    <figure
      className="bt-progression"
      aria-label="From focused tools, to connected workflows, to business systems"
    >
      <Flow
        steps={["Focused tools", "Connected workflows", "Business systems"]}
        icons={[Braces, PanelsTopLeft, Globe2]}
        stacked
      />
    </figure>
  );
}
