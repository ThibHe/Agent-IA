import { NavLink, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import {
  BrainCircuit,
  CalendarDays,
  FolderOpen,
  Landmark,
  LayoutDashboard,
  Mail,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { LogoMark } from './Logo';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/assistant', label: 'Assistant IA', icon: BrainCircuit },
  { to: '/patrimoine', label: 'Patrimoine', icon: Landmark },
  { to: '/agenda', label: 'Agenda', icon: CalendarDays },
  { to: '/emails', label: 'Emails', icon: Mail },
  { to: '/actualites', label: 'Actualités', icon: Newspaper },
  { to: '/automatisations', label: 'Automatisations', icon: Zap },
  { to: '/documents', label: 'Documents', icon: FolderOpen },
  { to: '/parametres', label: 'Paramètres', icon: Settings },
];

function SidebarContent({
  collapsed,
  onToggleCollapse,
  onCloseMobile,
  mobile = false,
}: {
  collapsed: boolean;
  onToggleCollapse?: () => void;
  onCloseMobile?: () => void;
  mobile?: boolean;
}) {
  const { settings, finance } = useApp();
  const location = useLocation();
  const isCollapsed = mobile ? false : collapsed;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={clsx('flex h-[72px] shrink-0 items-center border-b border-white/[0.045]', isCollapsed ? 'justify-center px-2' : 'gap-3.5 px-5')}>
        {!isCollapsed && (
          <>
            <LogoMark className="h-10 w-10 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-semibold tracking-wide text-ink">{settings.assistantName}</p>
              <p className="truncate text-[10px] font-medium uppercase tracking-[0.2em] text-muted/70">Centre de contrôle</p>
            </div>
          </>
        )}
        {onCloseMobile && (
          <button type="button" onClick={onCloseMobile} className="btn-icon" aria-label="Fermer le menu">
            <X size={18} aria-hidden="true" />
          </button>
        )}
        {onToggleCollapse && !isCollapsed && (
          <button type="button" onClick={onToggleCollapse} className="btn-icon h-8 w-8" aria-label="Réduire la barre latérale" title="Réduire la barre latérale">
            <PanelLeftClose size={17} aria-hidden="true" />
          </button>
        )}
      </div>

      {isCollapsed && onToggleCollapse && (
        <button
          type="button"
          onClick={onToggleCollapse}
          className="btn-icon mx-auto mt-2.5 h-9 w-9"
          aria-label="Déployer la barre latérale"
          title="Déployer la barre latérale"
        >
          <PanelLeftOpen size={17} aria-hidden="true" />
        </button>
      )}

      {!isCollapsed && <p className="px-6 pb-1 pt-6 text-[10px] font-semibold uppercase tracking-[0.22em] text-muted/50">Navigation</p>}

      <nav className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 py-3" aria-label="Navigation principale">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onCloseMobile}
              title={isCollapsed ? item.label : undefined}
              className={({ isActive }) =>
                clsx(
                  'nav-item',
                  isCollapsed && 'justify-center px-0',
                  (isActive || (item.to === '/patrimoine' && location.pathname.startsWith('/finary'))) && 'nav-item-active',
                )
              }
            >
              <Icon size={18} strokeWidth={1.8} className="shrink-0" aria-hidden="true" />
              {!isCollapsed && <span className="truncate">{item.label}</span>}
            </NavLink>
          );
        })}
      </nav>

      <div className="shrink-0 p-4">
        {isCollapsed ? (
          <div
            className="flex flex-col items-center gap-1.5 py-1 text-muted"
            title="Données stockées localement dans ce navigateur. Aucune donnée financière n'est envoyée sans votre action."
          >
            <ShieldCheck size={17} aria-hidden="true" />
            {finance.demoMode && <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-amber-400" aria-label="Mode démonstration actif" />}
          </div>
        ) : (
          <div className="px-2 py-1.5">
            <div className="flex items-center gap-2 text-xs font-medium text-ink/85">
              <ShieldCheck size={15} className="text-positive/90" aria-hidden="true" />
              <span>Stockage local</span>
              {finance.demoMode && <span className="ml-auto rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">Démo</span>}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted/75">Vos données restent dans ce navigateur. Aucun envoi sans votre action.</p>
          </div>
        )}
      </div>
    </div>
  );
}

export function Sidebar({
  collapsed,
  mobileOpen,
  onToggleCollapse,
  onCloseMobile,
}: {
  collapsed: boolean;
  mobileOpen: boolean;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
}) {
  return (
    <>
      <aside
        className={clsx(
          'sticky top-0 hidden h-screen shrink-0 border-r border-white/[0.055] bg-surface/35 backdrop-blur-2xl transition-[width] duration-500 ease-out lg:flex lg:flex-col',
          collapsed ? 'w-[84px]' : 'w-[272px]',
        )}
      >
        <SidebarContent collapsed={collapsed} onToggleCollapse={onToggleCollapse} />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-[65] lg:hidden" role="dialog" aria-modal="true" aria-label="Menu de navigation">
          <div className="absolute inset-0 animate-fade-in bg-black/70 backdrop-blur-sm" onClick={onCloseMobile} aria-hidden="true" />
          <aside className="relative flex h-full w-[286px] max-w-[86vw] animate-slide-in-right flex-col border-r border-white/[0.07] bg-[#0c0c11]/95 shadow-2xl backdrop-blur-2xl">
            <SidebarContent collapsed={false} onCloseMobile={onCloseMobile} mobile />
          </aside>
        </div>
      )}
    </>
  );
}
