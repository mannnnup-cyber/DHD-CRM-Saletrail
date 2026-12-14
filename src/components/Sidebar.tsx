import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { authHeaders } from '../lib/auth';
import {
  LayoutDashboard, Phone, CheckCircle2, ChartPie, FilePenLine,
  UserPlus, ShoppingCart, MessageSquare, Users,
  Calendar, Receipt, Settings, BookOpen, LogOut, X,
  BarChart3, MessageCircle, Mail, ContactRound, Smartphone, Mic, BrainCircuit,
  KeyRound, Loader2, CheckCircle, AlertCircle, Share2, PanelLeftClose, PanelLeftOpen
} from 'lucide-react';

interface SidebarProps {
  sidebarOpen: boolean;
  onCloseSidebar: () => void;
}

const NAV_ITEMS = [
  { section: 'Main', path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, role: 'all' },
  { section: 'Main', path: '/calls', label: 'Call Logs', icon: Phone, role: 'all' },
  { section: 'Main', path: '/tasks', label: 'Tasks', icon: CheckCircle2, role: 'all' },
  { section: 'Main', path: '/pipeline', label: 'Pipeline', icon: ChartPie, role: 'all' },
  { section: 'Main', path: '/quotes', label: 'Quotes', icon: FilePenLine, role: 'all' },
  { section: 'CRM', path: '/contacts', label: 'Contacts', icon: ContactRound, role: 'all' },
  { section: 'CRM', path: '/leads', label: 'Lead Import', icon: UserPlus, role: 'all' },
  { section: 'CRM', path: '/woocommerce', label: 'WooCommerce', icon: ShoppingCart, role: 'all' },
  { section: 'CRM', path: '/companion', label: 'Companion App', icon: Smartphone, role: 'all' },
  { section: 'CRM', path: '/templates', label: 'Templates', icon: MessageSquare, role: 'all' },
  { section: 'CRM', path: '/whatsapp', label: 'WhatsApp Inbox', icon: MessageCircle, role: 'all' },
  { section: 'CRM', path: '/inbox', label: 'Unified Inbox', icon: Mail, role: 'all' },
  { section: 'CRM', path: '/email', label: 'Email Management', icon: Mail, role: 'manager' },
  { section: 'CRM', path: '/social', label: 'Social Media', icon: Share2, role: 'all' },
  { section: 'CRM', path: '/content-studio', label: 'Content Studio', icon: Calendar, role: 'manager' },
  { section: 'Analytics', path: '/team', label: 'Team', icon: Users, role: 'manager' },
  { section: 'Analytics', path: '/reports', label: 'Reports', icon: BarChart3, role: 'all' },
  { section: 'Analytics', path: '/coaching', label: 'Call Coaching', icon: BrainCircuit, role: 'manager' },
  { section: 'System', path: '/recording-settings', label: 'Recording Settings', icon: Mic, role: 'manager' },
  { section: 'System', path: '/holidays', label: 'JA Holidays', icon: Calendar, role: 'all' },
  { section: 'System', path: '/invoices', label: 'Invoices', icon: Receipt, role: 'all' },
  { section: 'System', path: '/settings', label: 'Settings', icon: Settings, role: 'all' },
  { section: 'System', path: '/docs', label: 'Documentation', icon: BookOpen, role: 'all' },
];

const Sidebar: React.FC<SidebarProps> = ({ sidebarOpen, onCloseSidebar }) => {
  const { state, logout } = useApp();
  const { mustChangePassword, clearMustChangePassword } = useApp() as any;
  const user = state.user;
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('follops_sidebar_collapsed') === 'true'; } catch { return false; }
  });
  const toggleCollapsed = () => setCollapsed(value => {
    const next = !value;
    try { localStorage.setItem('follops_sidebar_collapsed', String(next)); } catch {}
    return next;
  });

  const getPath = () => window.location.hash.replace('#', '') || '/dashboard';
  const [currentPath, setCurrentPath] = useState(getPath);

  // Change password modal state
  const [showChangePw, setShowChangePw] = useState(false);
  const [cpCurrent, setCpCurrent] = useState('');
  const [cpNew, setCpNew] = useState('');
  const [cpConfirm, setCpConfirm] = useState('');
  const [cpLoading, setCpLoading] = useState(false);
  const [cpError, setCpError] = useState('');
  const [cpSuccess, setCpSuccess] = useState(false);

  // Force modal open when user has a temp password they must change
  const isForced = mustChangePassword === true;
  useEffect(() => {
    if (isForced) { setShowChangePw(true); setCpError(''); setCpSuccess(false); }
  }, [isForced]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setCpError('');
    if (cpNew !== cpConfirm) { setCpError('New passwords do not match'); return; }
    if (cpNew.length < 8) { setCpError('New password must be at least 8 characters'); return; }
    setCpLoading(true);
    try {
      const r = await fetch('/api/users?action=changePassword', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ currentPassword: cpCurrent, newPassword: cpNew })
      });
      const data = await r.json();
      if (data.success) {
        setCpSuccess(true);
        if (isForced && clearMustChangePassword) clearMustChangePassword();
        setTimeout(() => { setShowChangePw(false); setCpSuccess(false); setCpCurrent(''); setCpNew(''); setCpConfirm(''); }, 2000);
      } else {
        setCpError(data.error || 'Failed to change password');
      }
    } catch {
      setCpError('Network error');
    }
    setCpLoading(false);
  };

  useEffect(() => {
    const onHashChange = () => setCurrentPath(getPath());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const filteredItems = NAV_ITEMS.filter(item => {
    if (item.role === 'manager' && !['manager', 'owner'].includes(user?.role || '')) return false;
    return true;
  });

  const sections = [...new Set(filteredItems.map(i => i.section))];

  const handleNav = (path: string) => {
    window.location.hash = `#${path}`;
    onCloseSidebar();
  };

  const handleLogout = () => {
    logout();
    window.location.hash = '#/login';
  };

  return (
    <>
      {/* Mobile Overlay */}
      <div
        className={`fixed inset-0 z-40 bg-black/60 backdrop-blur-sm transition-opacity lg:hidden ${sidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onClick={onCloseSidebar}
      />

      {/* Sidebar — FollOps navy gradient (WP-FOLLOPS-REDESIGN Phase 2) */}
      <aside className={`
        fixed top-0 left-0 z-50 h-full w-64 bg-gradient-to-b from-surface-1 to-navy-ink border-r border-line
        flex flex-col transition-all duration-300 shrink-0
        ${collapsed ? 'lg:w-20' : 'lg:w-64'}
        lg:static lg:translate-x-0
        ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
      `}>

        {/* Logo — FollOps wordmark (BRAND.md secondary-attribution rule) */}
        <div className="h-16 flex items-center justify-between px-3 border-b border-line flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-gold rounded-lg flex items-center justify-center font-black text-navy-ink text-sm shadow-lg shadow-gold/20">
              F
            </div>
            <div className={collapsed ? 'lg:hidden' : ''}>
              <p className="text-text-hi font-bold text-sm leading-tight font-display">FollOps</p>
              <p className="text-text-low text-[10px]">by Dirty Hand Designs</p>
            </div>
          </div>
          <button
            onClick={onCloseSidebar}
            aria-label="Close navigation"
            className="lg:hidden p-1.5 text-text-low hover:text-text-hi hover:bg-surface-2 rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button type="button" onClick={toggleCollapsed} aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} aria-expanded={!collapsed} className="hidden lg:flex items-center justify-center p-2 mx-3 mt-2 text-text-mid hover:text-text-hi rounded-lg hover:bg-surface-2">
          {collapsed ? <PanelLeftOpen className="w-5 h-5"/> : <><PanelLeftClose className="w-5 h-5"/><span className="ml-2 text-xs">Collapse menu</span></>}
        </button>
        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {sections.map(section => (
            <div key={section} className="mb-6">
              <p className={`${collapsed ? 'lg:sr-only' : ''} text-[9px] uppercase tracking-widest text-text-low font-bold px-3 pb-2`}>
                {section}
              </p>
              <div className="space-y-0.5">
                {filteredItems
                  .filter(item => item.section === section)
                  .map(item => {
                    const isActive = currentPath === item.path ||
                      (item.path === '/dashboard' && currentPath === '/');
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.path}
                        aria-label={item.label}
                        title={item.label}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => handleNav(item.path)}
                        className={`
                          w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200
                          ${isActive
                            ? 'bg-surface-3 text-gold shadow-sm'
                            : 'text-text-mid hover:text-text-hi hover:bg-surface-2'
                          }
                        `}
                      >
                        <Icon className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
                        <span className={collapsed ? 'lg:hidden' : ''}>{item.label}</span>
                        {item.path === '/tasks' && (
                          <span className={`${collapsed ? 'lg:hidden' : ''} ml-auto text-[9px] bg-danger text-white w-5 h-5 rounded-full flex items-center justify-center font-bold animate-pulse`}>
                            {(state.tasks || []).filter((t: any) => !t.completed && new Date(t.dueDate) < new Date()).length || ''}
                          </span>
                        )}
                        {item.path === '/woocommerce' && (
                          <span className={`${collapsed ? 'lg:hidden' : ''} ml-auto w-2 h-2 bg-purple-500 rounded-full`} />
                        )}
                      </button>
                    );
                  })}
              </div>
            </div>
          ))}
        </nav>

        {/* User Profile */}
        <div className="p-3 border-t border-line flex-shrink-0">
          <div className={`flex items-center gap-3 px-3 py-2.5 rounded-lg bg-surface-2/60 ${collapsed ? 'lg:flex-col lg:px-0' : ''}`}>
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-gold to-iblue flex items-center justify-center text-navy-ink font-bold text-sm uppercase flex-shrink-0">
              {user?.name?.[0] || 'U'}
            </div>
            <div className={`flex-1 min-w-0 ${collapsed ? 'lg:hidden' : ''}`}>
              <p className="text-sm font-semibold text-text-hi truncate">{user?.name || 'User'}</p>
              <p className="text-[10px] text-text-low capitalize">
                {user?.role === 'owner' ? '👑 Owner' : user?.role === 'manager' ? '🏆 Manager' : '💼 Sales Rep'}
              </p>
            </div>
            <button
              onClick={() => { setShowChangePw(true); setCpError(''); setCpSuccess(false); }}
              className="p-1.5 text-text-low hover:text-gold hover:bg-gold/10 rounded-lg transition-colors flex-shrink-0"
              title="Change Password"
            >
              <KeyRound className="w-4 h-4" />
            </button>
            <button
              onClick={handleLogout}
              className="p-1.5 text-text-low hover:text-danger hover:bg-danger/10 rounded-lg transition-colors flex-shrink-0"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Change Password Modal — FollOps surface tokens */}
      {showChangePw && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-surface-1 border border-line rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-5 border-b border-line">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-gold" />
                <h3 className="text-sm font-semibold text-text-hi font-display">
                  {isForced ? 'Set Your Password' : 'Change Password'}
                </h3>
              </div>
              {/* Hide X when forced — user must change before continuing */}
              {!isForced && (
                <button onClick={() => setShowChangePw(false)} className="p-1 text-text-low hover:text-text-hi rounded-lg transition-colors">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="p-5">
              {isForced && !cpSuccess && (
                <div className="flex items-start gap-2 text-gold text-xs bg-gold/10 border border-gold/20 rounded-xl p-3 mb-4">
                  <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>You're using a temporary password. Please set a new one before continuing — enter the temporary password in the "Current Password" field.</span>
                </div>
              )}
              {cpSuccess ? (
                <div className="flex flex-col items-center gap-3 py-4">
                  <CheckCircle className="w-10 h-10 text-ok" />
                  <p className="text-ok font-medium text-sm">Password changed successfully</p>
                </div>
              ) : (
                <form onSubmit={handleChangePassword} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-text-mid mb-1.5">
                      {isForced ? 'Temporary Password' : 'Current Password'}
                    </label>
                    <input type="password" value={cpCurrent} onChange={e => setCpCurrent(e.target.value)} required
                      className="w-full bg-surface-2 border border-line rounded-xl py-2.5 px-3 text-text-hi text-sm placeholder-text-low focus:outline-none focus:ring-2 focus:ring-gold/50" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-text-mid mb-1.5">New Password</label>
                    <input type="password" value={cpNew} onChange={e => setCpNew(e.target.value)} required
                      placeholder="Min. 8 characters"
                      className="w-full bg-surface-2 border border-line rounded-xl py-2.5 px-3 text-text-hi text-sm placeholder-text-low focus:outline-none focus:ring-2 focus:ring-gold/50" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-text-mid mb-1.5">Confirm New Password</label>
                    <input type="password" value={cpConfirm} onChange={e => setCpConfirm(e.target.value)} required
                      className="w-full bg-surface-2 border border-line rounded-xl py-2.5 px-3 text-text-hi text-sm placeholder-text-low focus:outline-none focus:ring-2 focus:ring-gold/50" />
                  </div>
                  {cpError && (
                    <div className="flex items-center gap-2 text-danger text-xs">
                      <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                      {cpError}
                    </div>
                  )}
                  <button type="submit" disabled={cpLoading}
                    className="w-full bg-gold hover:bg-gold-soft disabled:opacity-60 text-navy-ink font-bold py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 text-sm">
                    {cpLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                    {cpLoading ? 'Updating…' : isForced ? 'Set Password & Continue' : 'Update Password'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default Sidebar;
