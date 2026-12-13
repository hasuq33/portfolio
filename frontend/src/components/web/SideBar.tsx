'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { FiLogOut } from 'react-icons/fi';
import ProfileDropdown from "./ProfileDropdown";
import { useUser } from "@/context/UserContext";
import { ThemeToggler } from "../ThemeToggler";

interface SidebarItem {
  key: string;
  sequence: number;
  name: string;
  icon: React.ReactNode;
  href?: string;
  section?: string;
  parents?: string[];
  accessKey?: string;
}

interface SideBarProps {
  menus: SidebarItem[];
  menuTitle: string;
  compactOnMobile?: boolean;
}

const SideBar: React.FC<SideBarProps> = ({
  menus,
  menuTitle = '',
  compactOnMobile = false,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  
  const pathName = usePathname();
  const selected = menus.filter((item) => item.href &&
    (pathName === item.href || pathName?.startsWith(`${item.href}/`)))
    .sort((left, right) => right.href!.length - left.href!.length)[0]?.href;

  // Dynamic title
  useEffect(() => {

    const currentMenu = menus.find(
      (item) => item.href === selected
    );

    document.title =
      currentMenu?.name || menuTitle;

  }, [selected, menus, menuTitle]);

  const {user, loading} = useUser();
  if(loading){
    return <div className="h-12 animate-pulse bg-muted/40 rounded-md"/>
  }

  if(!user) return

  const visibleMenus = menus.filter((menu) =>
    user.access.menuItemIds.includes(menu.key) && (!menu.accessKey || user.access.modelAccess[menu.accessKey]?.read),
  );

  return (
    <aside
      className={`
        dark:bg-gray-900 dark:text-white
        transition-all duration-300 ease-in-out
        h-full
        shrink-0 ${compactOnMobile ? (collapsed ? 'w-12 sm:w-16' : 'w-12 sm:w-60') : collapsed ? 'w-16' : 'w-60'}
        border-r border-gray-300 dark:border-gray-700
        rounded-xl
        flex flex-col
      `}
    >

      {/* Header */}
      <div className={`h-14 flex items-center justify-between px-4 border-b dark:border-gray-700 ${compactOnMobile ? 'px-2 sm:px-4' : ''}`}>

        {!collapsed && (
          <span className={`font-semibold ${compactOnMobile ? 'hidden sm:inline' : ''}`}>
            {menuTitle}
          </span>
        )}
        {compactOnMobile && <span className="text-xs font-semibold sm:hidden" title={menuTitle}>{menuTitle.slice(0,3)}</span>}

        <button
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className={`dark:text-gray-400 dark:hover:text-white cursor-pointer ${compactOnMobile ? "hidden sm:inline" : ""}`}
        >
          ☰
        </button>

      </div>

      {/* Menus */}
      <nav className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto overflow-x-hidden py-2">

        <div className="flex flex-col gap-y-2">

          {visibleMenus.map((menu, index) => (
            <React.Fragment key={menu.href ?? menu.key}>
            {!collapsed && menu.parents?.map((label, depth) => {
              const path = menu.parents!.slice(0, depth + 1).join("/");
              if (visibleMenus[index - 1]?.parents?.slice(0, depth + 1).join("/") === path) return null;
              const current = visibleMenus.some((item) => item.href === selected && item.parents?.slice(0, depth + 1).join("/") === path);
              return <div key={path} style={{paddingLeft: 16 + depth * 12}}
                className={`mt-2 py-1 text-xs font-semibold ${compactOnMobile ? 'hidden sm:block' : ''} ${current ? "text-primary" : "text-muted-foreground"}`}>{label}</div>;
            })}
            {menu.section && !collapsed && menu.section !== visibleMenus[index - 1]?.section && (
              <p className={`mt-2 px-4 text-[11px] font-medium uppercase tracking-wide text-muted-foreground ${compactOnMobile ? "hidden sm:block" : ""}`}>{menu.section}</p>
            )}

            <Link
              href={menu.href || '#'}
              aria-label={menu.name}
              aria-current={menu.href === selected ? "page" : undefined}
              title={menu.name}
              className={`
                flex items-center gap-3
                px-4 py-2
                hover:bg-gray-100
                dark:text-gray-300
                dark:hover:bg-gray-500
                dark:hover:text-white
                transition-colors

                ${menu.href === selected
                  ? 'bg-gray-200 font-semibold dark:bg-gray-800'
                  : ''
                }
              `}
            >

              <span className={`text-lg ${!collapsed && menu.parents?.length ? 'sm:ml-6' : ''}`}>
                {menu.icon}
              </span>

              {!collapsed && (
                <span className={`text-sm whitespace-nowrap ${compactOnMobile ? 'hidden sm:inline' : ''}`}>
                  {menu.name}
                </span>
              )}

            </Link>
            </React.Fragment>

          ))}

        </div>
        <div className='text-center'>
        <ProfileDropdown user={user} Class={`items-center gap-3 mx-3 mb-3 px-4 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-500 dark:hover:text-white transition-colors lg:hidden ${compactOnMobile ? "hidden sm:flex" : "flex"}`}/>
        <ThemeToggler propsClass={`lg:hidden  flex items-center gap-3   px-4  hover:bg-gray-100   dark:text-gray-300   dark:hover:bg-gray-500   dark:hover:text-white   transition-colors   `} />
        {/* Footer */}
        <Link
          href="/web"
          aria-label="Go to Dashboard"
          className="
            flex items-center gap-3
            px-4 py-2 mb-10
            hover:bg-gray-100
            dark:text-gray-300
            dark:hover:bg-gray-500
            dark:hover:text-white
            transition-colors
          "
        >

          <span className="text-lg">
            <FiLogOut />
          </span>

          {!collapsed && (
            <span className={`text-sm whitespace-nowrap ${compactOnMobile ? 'hidden sm:inline' : ''}`}>
              Go to Dashboard
            </span>
          )}

        </Link>
        </div>

      </nav>

    </aside>
  );
};

export default SideBar;
