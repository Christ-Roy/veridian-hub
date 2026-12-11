"use client"

import * as React from "react"
import Link from "next/link"
import {
  BotIcon,
  Building2Icon,
  KeyRoundIcon,
  Link2Icon,
  FileIcon,
  LayoutDashboardIcon,
  SettingsIcon,
  ShieldIcon,
  Users2Icon,
} from "lucide-react"

import { VeridianHubLogo } from "@/components/icons/VeridianHubLogo"
import { NavMain } from "@/components/nav-main"
import { NavUser } from "@/components/nav-user"
import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"

const navMain = [
  {
    title: "Tableau de bord",
    url: "/dashboard",
    icon: LayoutDashboardIcon,
  },
  {
    title: "Assistants IA",
    url: "/dashboard/ia",
    icon: BotIcon,
  },
  {
    title: "Organisation",
    url: "/dashboard/organisation",
    icon: Building2Icon,
  },
  {
    title: "Liaisons",
    url: "/dashboard/liaisons",
    icon: Link2Icon,
  },
  {
    title: "Membres",
    url: "/dashboard/workspace/members",
    icon: Users2Icon,
  },
  {
    title: "Facturation",
    url: "/dashboard/billing",
    icon: FileIcon,
  },
  {
    title: "Paramètres",
    url: "/dashboard/settings",
    icon: SettingsIcon,
  },
];

const ENTREE_COFFRE = { title: "Coffre", url: "/dashboard/coffre", icon: KeyRoundIcon };
/** Juste après « Organisation ». */
const IDX_COFFRE = navMain.findIndex((e) => e.url === "/dashboard/organisation") + 1;

export function AppSidebar({
  user,
  workspaceName,
  admin = false,
  coffre = false,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  user: {
    name: string;
    email: string;
    avatar: string;
  };
  /**
   * Nom du workspace courant. Affiché sous le logo Veridian pour rendre
   * l'objet visible (régression 2026-05-21 : workspaces invisibles côté UI).
   * Optionnel pour rester rétro-compatible — si absent, on n'affiche rien.
   */
  workspaceName?: string | null;
  /** Administrateur de plateforme : le lien vers l'administration. */
  admin?: boolean;
  /** Coffre clients câblé (COFFRE_WORKER_URL posée) : sinon pas d'entrée, jamais un menu mort (VER-284). */
  coffre?: boolean;
}) {
  const entrees = coffre ? [...navMain.slice(0, IDX_COFFRE), ENTREE_COFFRE, ...navMain.slice(IDX_COFFRE)] : navMain;
  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              className="data-[slot=sidebar-menu-button]:!p-1.5"
            >
              <Link href="/">
                <VeridianHubLogo size="sm" />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {workspaceName ? (
            <SidebarMenuItem>
              <div
                className="px-2 py-1 text-xs text-muted-foreground truncate"
                data-testid="sidebar-workspace-name"
                title={workspaceName}
              >
                {workspaceName}
              </div>
            </SidebarMenuItem>
          ) : null}
        </SidebarMenu>
        <div className="px-3 py-2">
          <AnimatedThemeToggler />
        </div>
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={admin ? [...entrees, { title: "Administration", url: "/dashboard/admin/clients", icon: ShieldIcon }] : entrees} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={user} />
      </SidebarFooter>
    </Sidebar>
  )
}
