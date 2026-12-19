import { useMemo, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  Ambulance,
  BarChart3,
  Bell,
  Building2,
  Cpu,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Route as RouteIcon,
  Search,
  Settings,
  ShieldAlert,
  TrendingUp,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { DEMO_ACCOUNTS, useEcosystem } from '../context/EcosystemContext.tsx';
import type { UserRole } from '../types/ecosystem.ts';
import { formatRelativeMin } from './StatusText.tsx';

export interface NavItem {
  path: string;
  label: string;
  icon: typeof LayoutDashboard;
  group: 'Operations' | 'Intelligence' | 'System';
}

export const NAV_ITEMS: NavItem[] = [
  { path: '/', label: 'Command Center', icon: LayoutDashboard, group: 'Operations' },
  { path: '/incidents', label: 'Live Incidents', icon: AlertOctagon, group: 'Operations' },
  { path: '/sos-portal', label: 'Citizen SOS', icon: ShieldAlert, group: 'Operations' },
  { path: '/detection', label: 'Accident Detection', icon: Radio, group: 'Operations' },
  { path: '/fleet', label: 'Ambulance Fleet', icon: Ambulance, group: 'Operations' },
  { path: '/hospitals', label: 'Hospital Network', icon: Building2, group: 'Operations' },
  { path: '/routing', label: 'Route Intelligence', icon: RouteIcon, group: 'Operations' },
  { path: '/responders', label: 'First Responders', icon: Users, group: 'Intelligence' },
  { path: '/hazards', label: 'Secondary Prevention', icon: ShieldAlert, group: 'Intelligence' },
  { path: '/digital-twin', label: 'Digital Twin', icon: Activity, group: 'Intelligence' },
  { path: '/predictive', label: 'Predictive Safety', icon: TrendingUp, group: 'Intelligence' },
  { path: '/reports', label: 'Reports & Analytics', icon: BarChart3, group: 'Intelligence' },
  { path: '/devices', label: 'Device Management', icon: Cpu, group: 'System' },
  { path: '/users', label: 'User Management', icon: Users, group: 'System' },
  { path: '/settings', label: 'Settings', icon: Settings, group: 'System' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    user,
    logout,
    switchDemoRole,
    wsStatus,
    snapshot,
    offlineQueue,
    toast,
    clearToast,
    markAllNotificationsRead,
    setSelectedIncidentId,
  } = useEcosystem();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const currentNav = NAV_ITEMS.find((n) => n.path === location.pathname) ?? NAV_ITEMS[0];
  const unreadCount = snapshot.notifications.filter((n) => !n.read).length;
  const pendingQueueCount = offlineQueue.filter((q) => q.stage !== 'Delivered').length;
  const pendingVerificationCount = snapshot.incidents.filter((i) => i.status === 'Pending Verification').length;

  const groups: NavItem['group'][] = ['Operations', 'Intelligence', 'System'];

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return { modules: [], incidents: [] };
    return {
      modules: NAV_ITEMS.filter((n) => n.label.toLowerCase().includes(q)).slice(0, 4),
      incidents: snapshot.incidents
        .filter(
          (i) =>
            i.id.toLowerCase().includes(q) ||
            i.title.toLowerCase().includes(q) ||
            i.locationName.toLowerCase().includes(q),
        )
        .slice(0, 4),
    };
  }, [searchQuery, snapshot.incidents]);

  const handleSignOut = async () => {
    await logout();
    navigate('/');
  };

  const renderNav = (onSelect?: () => void, isCollapsed = false) => (
    <div className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
      {groups.map((group) => (
        <div key={group} className="space-y-1">
          {!isCollapsed && (
            <div className="px-3 text-[11px] font-medium text-[#8B9099] mb-1.5">{group}</div>
          )}
          {NAV_ITEMS.filter((i) => i.group === group).map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                end={item.path === '/'}
                title={isCollapsed ? item.label : undefined}
                onClick={onSelect}
                className={({ isActive }) =>
                  `flex items-center ${isCollapsed ? 'justify-center px-2' : 'justify-between px-3'} gap-2 py-2 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-[#E52B32] text-white'
                      : 'text-[#C5CAD3] hover:text-white hover:bg-[#25282D]'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span className="flex items-center gap-2.5 min-w-0 truncate">
                      <Icon className="w-4 h-4 shrink-0" />
                      {!isCollapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!isCollapsed && item.path === '/incidents' && pendingVerificationCount > 0 && (
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isActive ? 'text-white' : 'text-[#F0A52B]'
                        }`}
                      >
                        {pendingVerificationCount}
                      </span>
                    )}
                    {!isCollapsed && item.path === '/detection' && pendingQueueCount > 0 && (
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isActive ? 'text-white' : 'text-[#60A5FA]'
                        }`}
                      >
                        {pendingQueueCount}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            );
          })}
        </div>
      ))}
    </div>
  );

  return (
    <div className="h-screen flex bg-[#F4F5F7] text-[#17191D] overflow-hidden">
      {/* Desktop Graphite Sidebar */}
      <aside
        className={`hidden lg:flex ${
          collapsed ? 'w-[68px]' : 'w-[248px]'
        } shrink-0 flex-col bg-[#17191D] text-white border-r border-[#25282D] transition-[width] duration-200`}
      >
        <div
          className={`h-14 ${
            collapsed ? 'px-2 justify-center' : 'px-4 justify-between'
          } flex items-center border-b border-[#25282D] shrink-0`}
        >
          <button
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 cursor-pointer min-w-0"
          >
            <div className="w-7 h-7 rounded bg-[#E52B32] flex items-center justify-center font-mono font-bold text-white text-xs shrink-0">
              RX
            </div>
            {!collapsed && (
              <span className="text-[15px] font-bold tracking-tight text-white whitespace-nowrap truncate">
                RapidResQ X
              </span>
            )}
          </button>
          {!collapsed && (
            <button
              onClick={() => setCollapsed(true)}
              className="p-1 text-[#8B9099] hover:text-white rounded cursor-pointer"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {collapsed && (
          <button
            onClick={() => setCollapsed(false)}
            className="mx-auto mt-2 p-1.5 text-[#8B9099] hover:text-white hover:bg-[#25282D] rounded cursor-pointer"
            aria-label="Expand sidebar"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}

        {renderNav(undefined, collapsed)}

        <div className="p-3 border-t border-[#25282D] space-y-2 shrink-0">
          {!collapsed && (
            <div className="px-2">
              <div className="text-xs font-medium text-white truncate">{user?.displayName}</div>
              <div className="text-[11px] text-[#8B9099] truncate mt-0.5">
                {user?.authMode === 'demo' ? 'Sandbox · ' : ''}
                {user?.role}
              </div>
            </div>
          )}
          <button
            onClick={() => void handleSignOut()}
            title={collapsed ? 'Sign out' : undefined}
            className={`w-full flex items-center ${
              collapsed ? 'justify-center' : ''
            } gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium text-[#C5CAD3] hover:text-white hover:bg-[#25282D] transition-colors cursor-pointer`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!collapsed && <span>Sign out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[#17191D]/60" onClick={() => setSidebarOpen(false)} />
          <aside className="relative w-64 max-w-[85vw] bg-[#17191D] text-white flex flex-col z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#25282D]">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded bg-[#E52B32] flex items-center justify-center font-mono font-bold text-white text-xs">
                  RX
                </div>
                <span className="text-[15px] font-bold text-white">RapidResQ X</span>
              </div>
              <button
                onClick={() => setSidebarOpen(false)}
                className="p-1 text-[#8B9099] hover:text-white cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderNav(() => setSidebarOpen(false), false)}
            <div className="p-3 border-t border-[#25282D] space-y-2 shrink-0">
              <div className="px-2">
                <div className="text-xs font-medium text-white truncate">{user?.displayName}</div>
                <div className="text-[11px] text-[#8B9099] truncate mt-0.5">
                  {user?.authMode === 'demo' ? 'Sandbox · ' : ''}
                  {user?.role}
                </div>
              </div>
              <button
                onClick={() => {
                  setSidebarOpen(false);
                  void handleSignOut();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium text-[#C5CAD3] hover:text-white hover:bg-[#25282D] transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>Sign out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Crisp White Top Header */}
        <header className="relative z-40 h-14 px-4 lg:px-6 flex items-center justify-between gap-4 border-b border-[#E5E7EB] bg-white shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 text-[#4B5563] hover:text-[#17191D] rounded-md cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-[15px] font-bold text-[#17191D] truncate whitespace-nowrap">
              {currentNav.label}
            </h1>
          </div>

          {/* Global search */}
          <div className="relative hidden md:block w-64 xl:w-80">
            <Search className="w-3.5 h-3.5 text-[#8B9099] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
              placeholder="Search incidents or modules..."
              aria-label="Global search"
              className="w-full h-8 pl-8 pr-3 text-xs bg-[#F4F5F7] border border-[#E5E7EB] rounded-md text-[#17191D] placeholder:text-[#8B9099] focus:outline-none focus:border-[#17191D] focus:bg-white"
            />
            {searchFocused && searchQuery.trim().length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white border border-[#E5E7EB] rounded-lg shadow-lg z-50 overflow-hidden text-xs">
                {searchResults.modules.length === 0 && searchResults.incidents.length === 0 ? (
                  <div className="px-3 py-3 text-[#6B7280]">No matching incidents or modules.</div>
                ) : (
                  <div className="divide-y divide-[#E5E7EB]">
                    {searchResults.modules.map((m) => (
                      <button
                        key={m.path}
                        onMouseDown={() => {
                          navigate(m.path);
                          setSearchQuery('');
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-[#F4F5F7] flex items-center justify-between cursor-pointer"
                      >
                        <span className="font-medium text-[#17191D]">{m.label}</span>
                        <span className="text-[11px] text-[#8B9099]">{m.group}</span>
                      </button>
                    ))}
                    {searchResults.incidents.map((inc) => (
                      <button
                        key={inc.id}
                        onMouseDown={() => {
                          setSelectedIncidentId(inc.id);
                          navigate('/incidents');
                          setSearchQuery('');
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-[#F4F5F7] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="truncate font-medium text-[#17191D]">{inc.title}</span>
                        <span className="font-mono text-[11px] text-[#E52B32] shrink-0">{inc.id}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden xl:flex items-center gap-1.5 text-xs font-medium whitespace-nowrap">
              {wsStatus === 'connected' && snapshot.settings.connectivityOnline ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-[#20A36B]" />
                  <span className="text-[#187A50]">Live · Verified API</span>
                </>
              ) : wsStatus === 'sandbox' && snapshot.settings.connectivityOnline ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-[#238BFF]" />
                  <span className="text-[#1B6EC2]">Local Sandbox</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-[#B86E00]" />
                  <span className="text-[#B86E00]">
                    {pendingQueueCount > 0 ? `Offline · ${pendingQueueCount} queued` : 'Offline'}
                  </span>
                </>
              )}
            </div>

            {user?.authMode === 'firebase' ? (
              <div className="hidden sm:flex items-center h-8 px-2.5 text-xs font-medium bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] rounded-md whitespace-nowrap">
                {user.role}
              </div>
            ) : (
              <select
                aria-label="Sandbox workspace role"
                value={user?.role || 'Emergency Coordinator'}
                onChange={(e) => switchDemoRole(e.target.value as UserRole)}
                className="hidden sm:block h-8 px-2.5 text-xs bg-[#F4F5F7] border border-[#E5E7EB] text-[#17191D] rounded-md focus:outline-none focus:border-[#17191D]"
              >
                {DEMO_ACCOUNTS.map((a) => (
                  <option key={a.role} value={a.role}>
                    Sandbox: {a.role}
                  </option>
                ))}
              </select>
            )}

            <div className="relative">
              <button
                onClick={() => setNotifOpen((o) => !o)}
                className="relative h-8 w-8 flex items-center justify-center rounded-md border border-[#E5E7EB] bg-white text-[#4B5563] hover:text-[#17191D] hover:bg-[#F4F5F7] cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#E52B32] text-[10px] font-mono font-semibold text-white flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-[#E5E7EB] rounded-lg shadow-xl z-50 overflow-hidden">
                  <div className="px-3.5 py-2.5 flex items-center justify-between border-b border-[#E5E7EB]">
                    <span className="text-xs font-bold text-[#17191D]">Operational Alerts</span>
                    <button
                      onClick={() => markAllNotificationsRead()}
                      className="text-[11px] font-medium text-[#238BFF] hover:text-[#1B6EC2] cursor-pointer"
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-[#E5E7EB]">
                    {snapshot.notifications.length === 0 ? (
                      <div className="p-4 text-xs text-[#6B7280]">No active alerts.</div>
                    ) : (
                      snapshot.notifications.slice(0, 12).map((n) => (
                        <button
                          key={n.id}
                          onClick={() => {
                            if (n.incidentId) {
                              setSelectedIncidentId(n.incidentId);
                              navigate('/incidents');
                            }
                            setNotifOpen(false);
                          }}
                          className={`w-full text-left px-3.5 py-2.5 hover:bg-[#F4F5F7] transition-colors cursor-pointer ${
                            n.read ? 'opacity-65' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span
                              className={`font-semibold truncate ${
                                n.severity === 'critical'
                                  ? 'text-[#E52B32]'
                                  : n.severity === 'warning'
                                    ? 'text-[#B86E00]'
                                    : n.severity === 'success'
                                      ? 'text-[#187A50]'
                                      : 'text-[#1B6EC2]'
                              }`}
                            >
                              {n.title}
                            </span>
                            <span className="text-[10px] font-mono text-[#8B9099] shrink-0 tabular-nums">
                              {formatRelativeMin(n.timestamp)}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#4B5563] mt-1 line-clamp-2">{n.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={() => navigate('/detection')}
              className="h-8 px-3 text-xs font-bold bg-[#E52B32] hover:bg-[#D02229] text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Simulate / SOS
            </button>

            <button
              onClick={() => void handleSignOut()}
              aria-label="Sign out"
              title="Sign out"
              className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium border border-[#E5E7EB] bg-white text-[#4B5563] hover:text-[#17191D] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </header>

        {/* Scrollable page body */}
        <main className="relative z-0 flex-1 overflow-y-auto p-4 lg:p-6">
          <div className="max-w-[1440px] mx-auto">{children}</div>
        </main>
      </div>

      {/* Inline toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-md border text-xs font-medium flex items-center gap-3 shadow-lg ${
            toast.tone === 'critical'
              ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
              : toast.tone === 'warning'
                ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                : toast.tone === 'success'
                  ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                  : 'bg-[#17191D] border-[#25282D] text-white'
          }`}
        >
          <span className="leading-snug">{toast.text}</span>
          <button onClick={clearToast} className="opacity-70 hover:opacity-100 shrink-0 cursor-pointer" aria-label="Dismiss">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
