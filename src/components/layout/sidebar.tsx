"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useState, useEffect } from "react";
import { 
  LayoutDashboard, 
  Box, 
  ShoppingCart, 
  Store, 
  Wallet,
  Settings,
  ChevronDown,
  Search,
  Building,
  LogOut,
  User,
  ShieldCheck,
  MonitorPlay,
  Sparkles,
  Check,
  Calculator
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/providers/auth-provider";

export function Sidebar({ isMobile }: { isMobile?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, activeProfile, role, branches, activeBranch, setActiveBranch } = useAuth();
  const [searchMenu, setSearchMenu] = useState("");
  
  const [isBranchDropdownOpen, setIsBranchDropdownOpen] = useState(false);
  
  const [openMenus, setOpenMenus] = useState<Record<string, boolean>>({
    'master': true,
    'transaksi': true,
    'gudang': false,
    'keuangan': false,
    'sistem': false,
  });

  const [rolePermissions, setRolePermissions] = useState<Record<string, boolean> | null>(null);
  const [loadingPerms, setLoadingPerms] = useState(true);

  useEffect(() => {
    async function loadPerms() {
      if (role === 'owner') {
        setLoadingPerms(false);
        return; // owner bypasses
      }
      
      const { data } = await supabase.from('store_settings').select('role_permissions').limit(1).maybeSingle();
      if (data?.role_permissions) {
        if (role === 'admin') {
          setRolePermissions(data.role_permissions.admin || {});
        } else {
          setRolePermissions(data.role_permissions.kasir || {});
        }
      } else {
        setRolePermissions({}); // no settings yet
      }
      setLoadingPerms(false);
    }
    if (role) loadPerms();
  }, [role]);

  useEffect(() => {
    if (pathname.includes('/products') || pathname.includes('/categories') || pathname.includes('/customers') || pathname.includes('/promos') || pathname.includes('/rewards')) {
      setOpenMenus(prev => ({ ...prev, master: true }));
    }
    if (pathname.includes('/approvals') || pathname.includes('/pos') || pathname.includes('/riwayat-transaksi') || pathname.includes('/tutup-kas') || pathname.includes('/returns')) {
      setOpenMenus(prev => ({ ...prev, transaksi: true }));
    }
    if (pathname.includes('/purchases') || pathname.includes('/suppliers') || pathname.includes('/slow-moving') || pathname.includes('/warehouse') || pathname.includes('/restock')) {
      setOpenMenus(prev => ({ ...prev, gudang: true }));
    }
    if (pathname.includes('/cashflow') || pathname.includes('/laporan-utama') || pathname.includes('/laporan-hpp') || pathname.includes('/reports')) {
      setOpenMenus(prev => ({ ...prev, keuangan: true }));
    }
    if (pathname.includes('/users') || pathname.includes('/settings') || pathname.includes('/audit-trail') || pathname.includes('/superadmin') || pathname.includes('/ai-insights')) {
      setOpenMenus(prev => ({ ...prev, sistem: true }));
    }
  }, [pathname]);

  const toggleMenu = (key: string) => {
    setOpenMenus(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const handleLogout = async () => { router.push("/select-profile"); return; 
    await supabase.auth.signOut();
    router.push("/login");
  };

  const branchList = [
    "Semua Cabang (Global)",
    "Cabang Pusat (Surabaya)",
    "Cabang 1 (Sidoarjo)",
  ];

  const permissionMap: Record<string, string> = {
    '/': 'Dashboard',
    '/owner-dashboard': 'Dashboard',
    '/products': 'Master Barang',
    '/categories': 'Kategori Barang',
    '/customers': 'Pelanggan',
    '/promos': 'Master Promo',
    '/rewards': 'Master Reward',
    '/approvals': 'Approval Owner', // Only owner/admin usually, map to "Pengaturan Akses" or similar? Wait, Approvals is missing from settings.
    '/pos': 'Kasir (POS)',
    '/riwayat-transaksi': 'Kasir (POS)', // History
    '/tutup-kas': 'Kasir (POS)',
    '/returns': 'Retur / Tukar Barang',
    '/purchases': 'Restock Barang',
    '/suppliers': 'Restock Barang', 
    '/slow-moving': 'Laporan Stok Mengendap',
    '/warehouse': 'Gudang Barang Bermasalah',
    '/restock': 'AI Restock',
    '/ai-insights': 'Insight AI Owner',
    '/cashflow': 'Buku Kas',
    '/laporan-utama': 'Laporan ERP',
    '/laporan-hpp': 'Laporan HPP',
    '/reports': 'Laporan ERP',
    '/users': 'Manajemen User',
    '/settings': 'Manajemen Sistem',
    '/audit-trail': 'Pengaturan Akses',
    '/superadmin': 'Pengaturan Akses', // Hide superadmin under pengaturan akses 
  };

  const hasAccess = (href: string) => {
    // Menu Super Admin Panel HANYA boleh muncul untuk akun / role yang menggunakan email vrimae
    if (href === '/superadmin') {
      const activeEmail = (activeProfile?.email || '').toLowerCase().trim();
      if (activeEmail) {
        return activeEmail.includes('vrimae');
      }
      // Fallback jika belum memilih profil, cek email sesi auth
      if (!activeProfile && user?.email) {
        return user.email.toLowerCase().trim().includes('vrimae');
      }
      return false;
    }

    if (role === 'owner') return true;
    if (loadingPerms) return false; // wait for fetch
    
    // Hardcode: Owner dashboard, approvals, ai insights, laporan-hpp, dan audit-trail strictly owner only
    if (['/owner-dashboard', '/approvals', '/ai-insights', '/audit-trail', '/laporan-hpp'].includes(href)) {
      return false; // Nobody except owner can see these
    }

    if (!rolePermissions) return false;
    
    // Akses ke halaman pengaturan/manajemen sistem dapat menggunakan key 'Manajemen Sistem' atau 'Pengaturan Akses'
    if (href === '/settings') {
      return rolePermissions['Manajemen Sistem'] === true || rolePermissions['Pengaturan Akses'] === true;
    }

    const permKey = permissionMap[href];
    if (!permKey) return false; // If we didn't map it, assume it's hidden
    
    return rolePermissions[permKey] === true;
  };

  const menuItems = [
    { 
      title: 'Master Data', icon: Box, key: 'master',
      children: [
        { title: 'Master Barang', href: '/products' },
        { title: 'Kategori Barang', href: '/categories' },
        { title: 'Pelanggan', href: '/customers' },
        { title: 'Master Promo', href: '/promos' },
        { title: 'Master Reward', href: '/rewards' },
      ].filter(c => hasAccess(c.href))
    },
    { 
      title: 'Transaksi', icon: ShoppingCart, key: 'transaksi',
      children: [
        { title: 'Approval Owner', href: '/approvals' },
        { title: 'Kasir (POS)', href: '/pos' },
        { title: 'Riwayat Transaksi', href: '/riwayat-transaksi' },
        { title: 'Tutup Kas', href: '/tutup-kas' },
        { title: 'Retur / Tukar', href: '/returns' },
      ].filter(c => hasAccess(c.href))
    },
    { 
      title: 'Gudang & Supplier', icon: Store, key: 'gudang',
      children: [
        { title: 'Restock Barang', href: '/purchases' },
        { title: 'Utang Supplier', href: '/suppliers' },
        { title: 'Stok Mengendap', href: '/slow-moving' },
        { title: 'Barang Bermasalah', href: '/warehouse' },
        { title: 'AI Restock', href: '/restock' },
      ].filter(c => hasAccess(c.href))
    },
    { 
      title: 'Keuangan & Laporan', icon: Wallet, key: 'keuangan',
      children: [
        { title: 'Buku Kas', href: '/cashflow' },
        { title: 'Laporan Utama', href: '/laporan-utama' },
        { title: 'Laporan HPP & Laba', href: '/laporan-hpp' },
        { title: 'Laporan (Lama)', href: '/reports' },
      ].filter(c => hasAccess(c.href))
    },
    { 
      title: 'Sistem & Admin', icon: Settings, key: 'sistem',
      children: [
        { title: 'Manajemen User', href: '/users' },
        { title: 'Pengaturan Sistem', href: '/settings' },
        { title: 'Audit Trail', href: '/audit-trail' },
        { title: 'Insight AI Owner', href: '/ai-insights' },
        { title: 'Super Admin Panel', href: '/superadmin' },
      ].filter(c => hasAccess(c.href))
    },
  ].filter(m => m.children.length > 0);

  return (
    <aside className={cn("w-[260px] bg-white dark:bg-[#13151a] border-r border-gray-100 dark:border-gray-800/50 flex-col h-screen sticky top-0 shrink-0 select-none overflow-hidden", !isMobile && "hidden md:flex", isMobile && "flex w-full h-full")}>
      <div className="h-16 flex items-center px-5 gap-3 shrink-0 border-b border-gray-50 dark:border-gray-800/40">
        <div className="w-8 h-8 rounded-full bg-pink-100 flex items-center justify-center text-pink-500 font-bold italic text-xs shadow-sm shrink-0">
          Septy
        </div>
        <span className="font-semibold text-lg tracking-normal text-gray-900 dark:text-gray-100 whitespace-nowrap">Septy Softlens</span>
      </div>

      <div className="px-4 py-3 shrink-0">
        <div className="relative">
          <Search className="h-4 w-4 absolute left-3 top-2.5 text-gray-400" />
          <input 
            type="text" 
            value={searchMenu}
            onChange={(e) => setSearchMenu(e.target.value)}
            placeholder="Cari menu / fitur..." 
            className="w-full pl-9 pr-4 py-2 bg-[#f8fafc] dark:bg-[#1e2329] border border-gray-100 dark:border-gray-800/50 rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 transition-all font-medium"
          />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 pb-4">
        {/* Cabang Switcher Interaktif */}
        <div className="mb-6 relative">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2 px-2">KONTINER AKTIF</p>
          <div 
            onClick={() => setIsBranchDropdownOpen(!isBranchDropdownOpen)}
            className="flex items-center justify-between bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-xl p-2.5 px-3 cursor-pointer hover:bg-gray-50 dark:hover:bg-[#2a303c] dark:bg-[#1e2329] transition-colors shadow-sm"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-300 truncate">
              <Building className="h-4 w-4 text-[#64748b] shrink-0" />
              <span className="truncate">{activeBranch?.name || "Pilih Cabang"}</span>
            </div>
            <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${isBranchDropdownOpen ? "rotate-180" : ""}`} />
          </div>

          {isBranchDropdownOpen && (
            <div className="absolute top-full left-0 right-0 mt-1 bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-xl shadow-lg z-50 p-1.5 space-y-1">
              {branches?.map((branch) => (
                <div
                  key={branch}
                  onClick={() => {
                    setActiveBranch(branch);
                    setIsBranchDropdownOpen(false);
                  }}
                  className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    activeBranch?.id === branch.id 
                      ? "bg-slate-100 dark:bg-[#2a303c] text-slate-900 dark:text-slate-100" 
                      : "text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-[#2a303c] dark:bg-[#1e2329]"
                  }`}
                >
                  <span>{branch.name}</span>
                  {activeBranch?.id === branch.id && <Check className="h-3.5 w-3.5" />}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Menu Utama */}
        {role === 'owner' && (
          <div className="mb-6">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2 px-2">MENU UTAMA</p>
            <ul className="space-y-1">
              <li>
                <Link
                  href="/owner-dashboard"
                  className={cn(
                    "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors",
                    pathname === '/owner-dashboard' ? "bg-[#f0f4ff] dark:bg-blue-900/20 text-slate-900 dark:text-slate-100" : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-[#2a303c] dark:bg-[#1e2329]"
                  )}
                >
                  <div className={cn("p-1.5 rounded-md", pathname === '/owner-dashboard' ? "bg-slate-900 text-white shadow-sm" : "bg-gray-50 dark:bg-[#1e2329] text-gray-500 dark:text-gray-400")}>
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  Dashboard Eksekutif
                </Link>
              </li>
              <li>
                <Link
                  href="/"
                  className={cn(
                    "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors",
                    pathname === '/' ? "bg-[#f0f4ff] dark:bg-blue-900/20 text-slate-900 dark:text-slate-100" : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-[#2a303c] dark:bg-[#1e2329]"
                  )}
                >
                  <div className={cn("p-1.5 rounded-md", pathname === '/' ? "bg-slate-900 text-white shadow-sm" : "bg-gray-50 dark:bg-[#1e2329] text-gray-500 dark:text-gray-400")}>
                    <MonitorPlay className="h-4 w-4" />
                  </div>
                  Dashboard Utama
                </Link>
              </li>
              <li>
                <Link
                  href="/laporan-hpp"
                  className={cn(
                    "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors",
                    pathname === '/laporan-hpp' ? "bg-[#f0f4ff] dark:bg-blue-900/20 text-slate-900 dark:text-slate-100" : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-[#2a303c] dark:bg-[#1e2329]"
                  )}
                >
                  <div className={cn("p-1.5 rounded-md", pathname === '/laporan-hpp' ? "bg-slate-900 text-white shadow-sm" : "bg-gray-50 dark:bg-[#1e2329] text-gray-500 dark:text-gray-400")}>
                    <Calculator className="h-4 w-4" />
                  </div>
                  Laporan HPP &amp; Laba
                </Link>
              </li>
            </ul>
          </div>
        )}

        {/* Kategori Menu Berantai */}
        <div>
          <ul className="space-y-1">
            {menuItems.map((item) => {
              const filteredChildren = item.children?.filter(c => 
                c.title.toLowerCase().includes(searchMenu.toLowerCase())
              );

              if (searchMenu && (!filteredChildren || filteredChildren.length === 0)) {
                return null;
              }

              return (
                <li key={item.title}>
                  <button 
                    onClick={() => toggleMenu(item.key!)}
                    className={cn("w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors", 
                      openMenus[item.key!] ? "text-gray-900 dark:text-gray-100" : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-[#2a303c] dark:bg-[#1e2329]"
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <div className={cn("p-1.5 rounded-md", openMenus[item.key!] ? "bg-gray-100 dark:bg-[#2a303c] text-gray-700 dark:text-gray-300" : "bg-gray-50 dark:bg-[#1e2329] text-gray-500 dark:text-gray-400")}>
                        <item.icon className="h-4 w-4" />
                      </div>
                      {item.title}
                    </div>
                    <ChevronDown className={cn("h-4 w-4 text-gray-400 transition-transform", openMenus[item.key!] ? "rotate-180" : "-rotate-90")} />
                  </button>
                  {(openMenus[item.key!] || searchMenu) && (
                    <ul className="mt-1 mb-2 ml-10 border-l border-gray-100 dark:border-gray-800/50 pl-4 space-y-1 py-1">
                      {(searchMenu ? filteredChildren : item.children)?.map(child => (
                        <li key={child.title}>
                          <Link 
                            href={child.href} 
                            className={cn(
                              "block py-2 text-sm font-semibold transition-colors px-3 -ml-3 rounded-md",
                              pathname === child.href ? "text-slate-900 dark:text-slate-100 bg-[#f0f4ff] dark:bg-blue-900/20" : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:text-gray-100"
                            )}
                          >
                            <div className="flex items-center gap-2">
                              {pathname === child.href && <item.icon className="h-3.5 w-3.5 opacity-80" />}
                              {child.title}
                            </div>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <div className="p-4 border-t border-gray-100 dark:border-gray-800/50 shrink-0 space-y-2">
        <div className="flex items-center justify-between mb-4 px-1">
          {role === 'owner' ? (
          <Link href="/store-profile" className="flex items-center gap-3 py-2 text-sm font-semibold text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:text-gray-100 transition-colors rounded-lg">
            <Settings className="h-4 w-4 text-gray-400" />
            Profil Toko
          </Link>
          ) : <span />}
          <ThemeToggle />
        </div>
        <div 
          onClick={handleLogout}
          className="flex items-center justify-between p-3 rounded-xl border border-gray-100 dark:border-gray-800/50 shadow-sm cursor-pointer hover:bg-red-50/50 hover:border-red-100 transition-colors"
          title="Klik untuk Logout"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-slate-900 text-white flex items-center justify-center font-bold">
              <User className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-gray-900 dark:text-gray-100 capitalize truncate max-w-[130px]">
                {activeProfile?.full_name || 'POS User'}
              </p>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                {role?.toUpperCase() || 'KASIR'}
              </p>
            </div>
          </div>
          <LogOut className="h-4 w-4 text-gray-400 hover:text-red-500" />
        </div>
      </div>
    </aside>
  );
}
