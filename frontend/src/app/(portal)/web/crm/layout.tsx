import { Suspense, type ReactNode } from "react";
import { FiFlag, FiLayers, FiTag, FiTarget, FiTrendingUp, FiUsers } from "react-icons/fi";
import SideBar from "@/components/web/SideBar";
import { SearchStatusBar } from "@/components/web/SearchStatusBar";
import { CRM_CONFIGURATION_ITEMS, CRM_MENU_ITEMS } from "@/config/navigation";
import { CrmSearchScope } from "@/components/core/views/crm/CrmSearchScope";

export default function CrmLayout({ children }: { children: ReactNode }) {
  const icons = [FiTarget, FiTrendingUp, FiUsers, FiLayers, FiTag, FiFlag];
  const menus = [...CRM_MENU_ITEMS, ...CRM_CONFIGURATION_ITEMS].map((menu, index) => {
    const Icon = icons[index];
    return {
    key: "crm",
    sequence: index + 1,
    name: menu.label,
    href: menu.href,
      icon: <Icon />,
      section: index >= CRM_MENU_ITEMS.length ? "Configuration" : undefined,
    };
  });
  return (
    <Suspense fallback={<div className="h-16 animate-pulse rounded-md bg-muted" />}>
      <CrmSearchScope>
        <div data-crm-workspace className="flex h-full overflow-hidden">
          <SideBar menus={menus} menuTitle="CRM" compactOnMobile />
          <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
            <div className="z-40 shrink-0">
              <SearchStatusBar />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1">{children}</div>
          </div>
        </div>
      </CrmSearchScope>
    </Suspense>
  );
}
