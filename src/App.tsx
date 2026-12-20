import React, { useState, useEffect, useRef } from 'react';
import { HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext';
import Sidebar from './components/Sidebar';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import CallLogs from './pages/CallLogs';
import Tasks from './pages/Tasks';
import Pipeline from './pages/Pipeline';
import Quotes from './pages/Quotes';
import LeadImport from './pages/LeadImport';
import WooCommerce from './pages/WooCommerce';
import CompanionApp from './pages/CompanionApp';
import CoachingDashboard from './pages/CoachingDashboard';
import RecordingSettings from './pages/RecordingSettings';
import Templates from './pages/Templates';
import Team from './pages/Team';
import Reports from './pages/Reports';
import Holidays from './pages/Holidays';
import Invoices from './pages/Invoices';
import Settings from './pages/Settings';
import Documentation from './pages/Documentation';
import WhatsApp from './pages/WhatsApp';
import Recovery from './pages/Recovery';
import EmailInbox from './pages/EmailInbox';
import UnifiedInbox from './pages/UnifiedInbox';
import Contacts from './pages/Contacts';
import ContactProfile from './pages/ContactProfile';
import SocialMedia from './pages/SocialMedia';
import ContentStudio from './pages/ContentStudio';
import ContactModal from './components/ContactModal';
import ActionList from './components/ActionList';
import { authHeaders } from './lib/auth';
import {
  Menu, Bell, Search, X, LogOut, User,
  ChevronDown, AlertTriangle, Smartphone
} from 'lucide-react';

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error: error.message };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-surface-0 flex items-center justify-center p-4">
          <div className="bg-surface-1 border border-danger/30 rounded-2xl p-8 max-w-md w-full text-center">
            <div className="w-16 h-16 bg-danger/10 rounded-full flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="w-8 h-8 text-danger" />
            </div>
            <h2 className="text-xl font-bold text-text-hi mb-2 font-display">Something went wrong</h2>
            <p className="text-text-mid text-sm mb-6">{this.state.error}</p>
            <button
              onClick={() => { localStorage.clear(); window.location.reload(); }}
              className="bg-gold hover:bg-gold-soft text-navy-ink font-bold px-6 py-3 rounded-xl transition-colors"
            >
              Reset & Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const JAMAICA_HOLIDAYS = [
  { date: '01-01', name: "New Year's Day" },
  { date: '02-24', name: "Bob Marley Birthday (observed)" },
  { date: '04-18', name: "Good Friday" },
  { date: '04-21', name: "Easter Monday" },
  { date: '05-23', name: "Labour Day" },
  { date: '08-01', name: "Emancipation Day" },
  { date: '08-06', name: "Independence Day" },
  { date: '10-20', name: "National Heroes Day" },
  { date: '12-25', name: "Christmas Day" },
  { date: '12-26', name: "Boxing Day" },
];

function getJamaicaHoliday(): string | null {
  const now = new Date();
  const monthDay = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const holiday = JAMAICA_HOLIDAYS.find(h => h.date === monthDay);
  return holiday ? holiday.name : null;
}

const AppInner: React.FC = () => {
  const isWhatsApp=useLocation().pathname==='/whatsapp';
  const { state, logout } = useApp();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [showSearch, setShowSearch] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [selectedContact, setSelectedContact] = useState<any>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const todayHoliday = getJamaicaHoliday();

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowSearch(false);
        setSearchResults([]);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setShowProfile(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (searchQuery.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    const q = searchQuery.toLowerCase();
    const results: any[] = [];
    (state.leads || []).slice(0, 3).forEach(l => {
      if (l.name?.toLowerCase().includes(q) || l.company?.toLowerCase().includes(q)) {
        results.push({ type: 'Lead', label: l.name, sub: l.company, path: '/leads' });
      }
    });
    (state.deals || []).slice(0, 3).forEach(d => {
      if (d.name?.toLowerCase().includes(q)) {
        results.push({ type: 'Deal', label: d.name, sub: d.stage, path: '/pipeline' });
      }
    });
    setSearchResults(results.slice(0, 6));
  }, [searchQuery, state.leads, state.deals]);

  useEffect(() => {
    fetch('/api/crm?target=opportunities', { headers: authHeaders() })
      .then(r => r.json())
      .then(json => setUnreadCount(json.count || 0))
      .catch(() => {});
  }, []);

  if (!state.user) {
    return <Login />;
  }

  const handleLogout = () => {
    logout();
    window.location.hash = '#/login';
  };

  return (
    <div className={`flex h-dvh bg-surface-0 text-text-hi ${isWhatsApp?'overflow-clip':'overflow-hidden'}`}>
      {/* Sidebar */}
      <Sidebar
        sidebarOpen={sidebarOpen}
        onCloseSidebar={() => setSidebarOpen(false)}
      />

      {/* Main Content */}
      <div className={`flex-1 flex flex-col min-w-0 ${isWhatsApp?'min-h-0 overflow-clip':'overflow-hidden'}`}>

        {/* Header — FollOps top bar (Phase 2) */}
        <header className="h-16 bg-surface-1/80 backdrop-blur-sm border-b border-line flex items-center justify-between px-4 lg:px-6 flex-shrink-0 z-30">

          {/* Left: Hamburger + Logo */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 text-text-mid hover:text-text-hi hover:bg-surface-2 rounded-lg transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="hidden lg:flex items-center gap-2">
              <div className="w-2 h-8 bg-gradient-to-b from-gold to-iblue rounded-full" />
              <span className="text-sm text-text-mid font-medium font-display">FollOps</span>
            </div>
          </div>

          {/* Center: Search */}
          <div className="flex-1 max-w-md mx-4" ref={searchRef}>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-low" />
              <input
                type="text"
                placeholder="Search leads, deals, contacts..."
                value={searchQuery}
                onChange={e => { setSearchQuery(e.target.value); setShowSearch(true); }}
                onFocus={() => setShowSearch(true)}
                className="w-full bg-surface-2/60 border border-line rounded-xl pl-9 pr-4 py-2 text-sm text-text-hi placeholder-text-low focus:outline-none focus:border-gold/50 focus:bg-surface-2 transition-all"
              />
              {searchQuery && (
                <button onClick={() => { setSearchQuery(''); setSearchResults([]); }} className="absolute right-3 top-1/2 -translate-y-1/2">
                  <X className="w-4 h-4 text-text-low hover:text-text-hi" />
                </button>
              )}
              {/* Search Results */}
              {showSearch && searchResults.length > 0 && (
                <div className="absolute top-full left-0 right-0 mt-2 bg-surface-2 border border-line rounded-xl shadow-2xl overflow-hidden z-50">
                  {searchResults.map((r, i) => (
                    <button
                      key={i}
                      onClick={() => { window.location.hash = `#${r.path}`; setShowSearch(false); setSearchQuery(''); }}
                      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-3 transition-colors text-left"
                    >
                      <span className="text-xs bg-gold/15 text-gold px-2 py-0.5 rounded font-medium">{r.type}</span>
                      <div>
                        <p className="text-sm text-text-hi font-medium">{r.label}</p>
                        <p className="text-xs text-text-low">{r.sub}</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Notifications + Profile */}
          <div className="flex items-center gap-2">

            {/* Companion App download icon */}
            <div className="relative group">
              <button
                onClick={() => { window.location.hash = '#/companion'; }}
                className="p-2 text-text-mid hover:text-ok hover:bg-surface-2 rounded-lg transition-colors"
                title="Get the Android companion app"
              >
                <Smartphone className="w-5 h-5" />
              </button>
              {/* Tooltip */}
              <div className="absolute right-0 top-full mt-2 w-44 bg-surface-2 border border-line rounded-xl shadow-2xl z-50 px-3 py-2.5 hidden group-hover:block pointer-events-none">
                <p className="text-xs font-semibold text-text-hi">Companion App</p>
                <p className="text-xs text-text-mid mt-0.5">Download the Android app for call sync & recording</p>
              </div>
            </div>

            {/* Notification Bell */}
            <div className="relative" ref={notifRef}>
              <button
                onClick={() => { setShowNotifications(!showNotifications); setShowProfile(false); }}
                className="relative p-2 text-text-mid hover:text-text-hi hover:bg-surface-2 rounded-lg transition-colors"
              >
                <Bell className="w-5 h-5" />
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 w-4 h-4 bg-danger rounded-full text-[9px] font-bold text-white flex items-center justify-center animate-pulse">
                    {unreadCount}
                  </span>
                )}
              </button>
              {showNotifications && (
                <div className="absolute right-0 top-full mt-2 w-96 bg-surface-2 border border-line rounded-xl shadow-2xl z-50 overflow-hidden">
                  <div className="flex items-center justify-between p-4 border-b border-line">
                    <h3 className="font-semibold text-text-hi font-display">Action Items</h3>
                    <button onClick={() => setShowNotifications(false)} className="text-xs text-text-low hover:text-text-mid">Close</button>
                  </div>
                  <div className="p-3 max-h-96 overflow-y-auto">
                    <ActionList onCountChange={setUnreadCount} compact />
                  </div>
                </div>
              )}
            </div>

            {/* User Profile */}
            <div className="relative" ref={profileRef}>
              <button
                onClick={() => { setShowProfile(!showProfile); setShowNotifications(false); }}
                className="flex items-center gap-2 p-1.5 hover:bg-surface-2 rounded-lg transition-colors"
              >
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-gold to-iblue flex items-center justify-center text-navy-ink font-bold text-sm uppercase">
                  {state.user?.name?.[0] || 'U'}
                </div>
                <div className="hidden md:block text-left">
                  <p className="text-sm font-medium text-text-hi leading-tight">{state.user?.name}</p>
                  <p className="text-xs text-text-low capitalize leading-tight">{state.user?.role}</p>
                </div>
                <ChevronDown className="w-4 h-4 text-text-low hidden md:block" />
              </button>
              {showProfile && (
                <div className="absolute right-0 top-full mt-2 w-56 bg-surface-2 border border-line rounded-xl shadow-2xl z-50 overflow-hidden">
                  <div className="p-4 border-b border-line">
                    <p className="font-semibold text-text-hi">{state.user?.name}</p>
                    <p className="text-sm text-text-mid">{state.user?.email}</p>
                    <span className={`inline-block mt-1 text-xs px-2 py-0.5 rounded-full font-medium ${state.user?.role === 'owner' ? 'bg-gold/15 text-gold' : state.user?.role === 'manager' ? 'bg-purple-500/20 text-purple-400' : 'bg-iblue/20 text-iblue'}`}>
                      {state.user?.role === 'owner' ? '👑 Owner' : state.user?.role === 'manager' ? '🏆 Manager' : '💼 Sales Rep'}
                    </span>
                  </div>
                  <div className="p-2">
                    <button
                      onClick={() => { window.location.hash = '#/settings'; setShowProfile(false); }}
                      className="w-full flex items-center gap-3 px-3 py-2 text-sm text-text-mid hover:text-text-hi hover:bg-surface-3 rounded-lg transition-colors"
                    >
                      <User className="w-4 h-4" />
                      Profile Settings
                    </button>
                    <button
                      onClick={handleLogout}
                      className="w-full flex items-center gap-3 px-3 py-2 text-sm text-danger hover:text-danger/90 hover:bg-danger/10 rounded-lg transition-colors"
                    >
                      <LogOut className="w-4 h-4" />
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Jamaica Holiday Banner */}
        {todayHoliday && (
          <div className="bg-gradient-to-r from-green-900/40 via-amber-900/40 to-black/40 border-b border-gold/20 px-6 py-2 flex items-center gap-3">
            <span className="text-lg">🇯🇲</span>
            <p className="text-sm text-amber-300 font-medium">
              Today is <strong>{todayHoliday}</strong> — Jamaica Public Holiday. Call blocking is active.
            </p>
          </div>
        )}

        {/* Page Content */}
        <main data-layout={isWhatsApp?'conversation':'page'} className={isWhatsApp?'flex-1 min-h-0 min-w-0 flex flex-col overflow-clip':'flex-1 min-h-0 overflow-y-auto'}>
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/calls" element={<CallLogs />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/pipeline" element={<Pipeline />} />
            <Route path="/quotes" element={<Quotes />} />
            <Route path="/leads" element={<LeadImport />} />
            <Route path="/woocommerce" element={<WooCommerce />} />
            <Route path="/companion" element={<CompanionApp />} />
            <Route path="/coaching" element={<CoachingDashboard />} />
            <Route path="/recording-settings" element={<RecordingSettings />} />
            <Route path="/templates" element={<Templates />} />
            <Route path="/team" element={<Team />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/holidays" element={<Holidays />} />
            <Route path="/invoices" element={<Invoices />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/docs" element={<Documentation />} />
            <Route path="/whatsapp" element={<WhatsApp />} />
            <Route path="/email" element={<EmailInbox />} />
            <Route path="/inbox" element={<UnifiedInbox />} />
            <Route path="/contacts" element={<Contacts />} />
            <Route path="/contacts/:id" element={<ContactProfile />} />
            <Route path="/social" element={<SocialMedia />} />
            <Route path="/content-studio" element={<ContentStudio />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </main>
      </div>

      {/* Contact Modal */}
      {selectedContact && (
        <ContactModal
          contact={selectedContact}
          onClose={() => setSelectedContact(null)}
        />
      )}
    </div>
  );
};

const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <HashRouter>
        <Routes>
          {/* Recovery has its own one-time credentials, independent of CRM login. */}
          <Route path="/recovery" element={<Recovery />} />
          <Route path="*" element={<AppProvider><AppInner /></AppProvider>} />
        </Routes>
      </HashRouter>
    </ErrorBoundary>
  );
};

export default App;
