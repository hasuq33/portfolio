"use client";

import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  Menu,
  Moon,
  Sun,
  X,
} from "lucide-react";
import { useTheme } from "next-themes";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { BalarkBrand } from "@/components/website/BalarkBrand";
import {
  companyLinks,
  websiteProductMenu,
  websiteRoutes,
} from "@/config/website-navigation";

function ProductsMenu() {
  const [industry, setIndustry] = useState(0);
  const id = useId();

  function handleTabKey(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    const count = websiteProductMenu.length;
    let next = index;
    switch (event.key) {
      case "ArrowUp":
        next = (index - 1 + count) % count;
        break;
      case "ArrowDown":
        next = (index + 1) % count;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = count - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    setIndustry(next);
    document.getElementById(id + "-tab-" + next)?.focus();
  }

  return (
    <details
      name="balark-header-menu"
      className="bt-disclosure bt-products-menu"
    >
      <summary className="bt-nav-control">
        Products <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <div className="bt-megamenu">
        <div
          className="bt-megamenu__tabs"
          role="tablist"
          aria-label="Product industries"
          aria-orientation="vertical"
        >
          {websiteProductMenu.map(({ id: key, label }, index) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={id + "-tab-" + index}
              aria-selected={industry === index}
              aria-controls={id + "-panel-" + index}
              tabIndex={industry === index ? 0 : -1}
              onClick={() => setIndustry(index)}
              onKeyDown={(event) => handleTabKey(event, index)}
            >
              {label}
            </button>
          ))}
        </div>
        {websiteProductMenu.map(({ id: key, products }, index) => (
          <div
            key={key}
            className="bt-megamenu__products"
            role="tabpanel"
            id={id + "-panel-" + index}
            aria-labelledby={id + "-tab-" + index}
            hidden={industry !== index}
          >
            {products.map((product) => (
              <Link key={product.id} href={"/#" + product.id}>
                <strong>{product.name}</strong>
                <span>{product.status}</span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            ))}
          </div>
        ))}
      </div>
    </details>
  );
}

export default function Header() {
  const { setTheme } = useTheme();
  const headerRef = useRef<HTMLElement>(null);
  const mobileButton = useRef<HTMLButtonElement>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navId = useId();

  function closeMenus() {
    headerRef.current
      ?.querySelectorAll<HTMLDetailsElement>("details[open]")
      .forEach((menu) => {
        menu.open = false;
      });
    setMobileOpen(false);
  }

  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !headerRef.current?.contains(event.target)
      )
        closeMenus();
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  return (
    <header
      ref={headerRef}
      className="bt-header"
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("a"))
          closeMenus();
      }}
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          closeMenus();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        const openMenu =
          event.currentTarget.querySelector<HTMLDetailsElement>(
            "details[open]",
          );
        if (openMenu) {
          openMenu.open = false;
          openMenu.querySelector("summary")?.focus();
        } else if (mobileOpen) {
          setMobileOpen(false);
          mobileButton.current?.focus();
        }
      }}
    >
      <a className="bt-skip" href="#main-content">
        Skip to content <ArrowDownRight size={16} aria-hidden="true" />
      </a>
      <div className="bt-wrap bt-header__row">
        <BalarkBrand />
        <nav
          id={navId}
          aria-label="Main navigation"
          className="bt-navigation"
          data-mobile-open={mobileOpen}
        >
          <ProductsMenu />
          <Link className="bt-nav-control" href={websiteRoutes.novaApps}>
            Nova Apps
          </Link>
          <details
            name="balark-header-menu"
            className="bt-disclosure bt-company-menu"
          >
            <summary className="bt-nav-control">
              Company <ChevronDown size={15} aria-hidden="true" />
            </summary>
            <ul className="bt-popover">
              {companyLinks.map((link) => (
                <li key={link.label}>
                  <Link href={link.href}>
                    {link.label}
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </details>
          <Link
            className="bt-nav-control bt-mobile-contact"
            href={websiteRoutes.contact}
          >
            Contact Us <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </nav>
        <div className="bt-header__actions">
          <Link className="bt-header-contact" href={websiteRoutes.contact}>
            Contact Us <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
          <details
            name="balark-header-menu"
            className="bt-disclosure bt-theme-menu"
          >
            <summary className="bt-icon-control" aria-label="Choose theme">
              <Sun className="bt-sun" size={19} aria-hidden="true" />
              <Moon className="bt-moon" size={19} aria-hidden="true" />
            </summary>
            <ul className="bt-popover" aria-label="Theme options">
              {(["light", "dark", "system"] as const).map((theme) => (
                <li key={theme}>
                  <button
                    type="button"
                    onClick={(event) => {
                      setTheme(theme);
                      const menu = event.currentTarget.closest("details");
                      if (menu) {
                        menu.open = false;
                        menu.querySelector("summary")?.focus();
                      }
                    }}
                  >
                    {theme === "system"
                      ? "System default"
                      : theme === "light"
                        ? "Light"
                        : "Dark"}
                  </button>
                </li>
              ))}
            </ul>
          </details>
          <button
            ref={mobileButton}
            type="button"
            className="bt-icon-control bt-mobile-menu"
            aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
            aria-expanded={mobileOpen}
            aria-controls={navId}
            onClick={() => (mobileOpen ? closeMenus() : setMobileOpen(true))}
          >
            {mobileOpen ? (
              <X size={21} aria-hidden="true" />
            ) : (
              <Menu size={21} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
