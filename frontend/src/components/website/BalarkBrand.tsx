import { websiteRoutes } from "@/config/website-navigation";
import Link from "next/link";

export function BalarkMark() {
  return (
    <svg className="bt-mark" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="currentColor" />
      <path
        d="M7 23h4.5l7-14H14L7 23Zm7 0h4.5l5-10H19l-5 10Zm7 0h4.5l2-4H23l-2 4Z"
        fill="var(--bt-page, white)"
      />
    </svg>
  );
}

export function BalarkBrand() {
  return (
    <Link
      href={websiteRoutes.home}
      className="bt-brand"
      aria-label="Balark Technologies homepage"
    >
      <BalarkMark />
      <span className="bt-brand__name">
        Balark<span>Technologies</span>
      </span>
    </Link>
  );
}
