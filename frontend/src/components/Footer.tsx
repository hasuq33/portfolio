import { ArrowUpRight } from "lucide-react";
import { BalarkBrand } from "@/components/website/BalarkBrand";
import {
  companyLinks,
  liveWebsiteLinks,
  socialLinks,
  websiteRoutes,
} from "@/config/website-navigation";

export default function Footer() {
  const year = new Date().getUTCFullYear();
  const policies = liveWebsiteLinks([
    websiteRoutes.privacy,
    websiteRoutes.terms,
  ]);

  return (
    <footer className="bt-footer">
      <div className="bt-wrap">
        <div className="bt-footer__top">
          <div className="bt-footer__brand">
            <BalarkBrand />
            <p>
              Software products and technology solutions built around practical
              business needs.
            </p>
          </div>
          <nav aria-label="Footer navigation" className="bt-footer__nav">
            <div>
              <h2>Products</h2>
              <ul>
                <li>
                  <a href={websiteRoutes.novaApps}>Nova Apps</a>
                </li>
                <li>
                  <a href={websiteRoutes.products}>Product previews</a>
                </li>
              </ul>
            </div>
            <div>
              <h2>Company</h2>
              <ul>
                {companyLinks.map((link) => (
                  <li key={link.label}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
                <li>
                  <a href={websiteRoutes.contact}>Contact Us</a>
                </li>
              </ul>
            </div>
          </nav>
        </div>
        <div className="bt-footer__bottom">
          <span>© {year} Balark Technologies</span>
          <ul>
            {policies.map((link) => (
              <li key={link.label}>
                <a href={link.href}>{link.label}</a>
              </li>
            ))}
            {socialLinks.map((link) => (
              <li key={link.label}>
                <a href={link.href}>{link.label}</a>
              </li>
            ))}
            <li>
              <a href={websiteRoutes.workspace}>
                ERP workspace <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            </li>
          </ul>
        </div>
      </div>
    </footer>
  );
}
