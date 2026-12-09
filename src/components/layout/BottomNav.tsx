import { Home, Search, Calendar, Heart, User, LayoutDashboard, Bell, BarChart3, Store, Users } from "lucide-react";
import { motion } from "framer-motion";
import { useLocation, useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useLang } from "@/contexts/LangContext";
import { useAuth } from "@/contexts/AuthContext";
import { usePendingCount } from "@/hooks/useProviderBookings";
import { useKeyboardOpen } from "@/hooks/useKeyboardOpen";
import { useUnreadNotificationCount } from "@/hooks/useUnreadNotificationCount";
import { isProviderSlugPath } from "@/lib/providerSlugRoute";

export function BottomNav() {
  const location = useLocation();
  // Android resizes the page for the keyboard (interactive-widget=
  // resizes-content), which would lift this fixed bar on top of the keyboard
  // and over whatever is being typed. Step aside while typing.
  const keyboardOpen = useKeyboardOpen();
  const navigate = useNavigate();
  const { t } = useLang();
  const { isProvider, isAdmin } = useAuth();

  // Full-screen pages render no bar at all (see the early return below).
  // A provider's short link (/b-active) is the provider page under another
  // address, so it hides the bar exactly as /provider/* does.
  const hidden =
    location.pathname.startsWith("/provider/") ||
    location.pathname === "/nearby" ||
    isProviderSlugPath(location.pathname);

  // Provider-only: count of bookings awaiting approval. Returns 0 (no fetch)
  // for customers/logged-out, so it's safe to call unconditionally here.
  const pendingCount = usePendingCount();

  // Shared with the home header bell. Not fetched while the bar is hidden —
  // there is no bell on screen to keep fresh.
  const unreadCount = useUnreadNotificationCount({ enabled: !hidden });

  // Admin nav takes precedence (an admin is never shown the consumer/provider
  // bar). Non-admins are completely unaffected by this branch.
  const navItems = isAdmin
    ? [
        { icon: LayoutDashboard, label: t("adminTabDashboard"), path: "/admin" },
        { icon: Store, label: t("adminProviders"), path: "/admin/providers" },
        { icon: Users, label: t("adminCustomers"), path: "/admin/customers" },
        { icon: User, label: t("profile"), path: "/profile" },
      ]
    : isProvider
    ? [
        { icon: LayoutDashboard, label: t("dashboard"), path: "/dashboard" },
        { icon: BarChart3, label: t("statisticsTitle"), path: "/statistics" },
        { icon: Calendar, label: t("calendar"), path: "/calendar", badge: pendingCount },
        { icon: Bell, label: t("notificationsLabel"), path: "/notifications", badge: unreadCount },
        { icon: User, label: t("profile"), path: "/profile" },
      ]
    : [
        { icon: Home, label: t("home"), path: "/" },
        { icon: Search, label: t("explore"), path: "/explore" },
        { icon: Calendar, label: t("bookings"), path: "/bookings" },
        { icon: Bell, label: t("notificationsLabel"), path: "/notifications", badge: unreadCount },
        { icon: User, label: t("profile"), path: "/profile" },
      ];

  // Hide BottomNav on full-screen pages
  if (hidden) {
    return null;
  }

  return (
    <nav
      className={cn(
        "fixed bottom-0 left-0 right-0 z-50 border-t border-border bg-card/80 backdrop-blur-xl",
        keyboardOpen && "hidden",
        // Provider desktop frame: align the bar with the centered provider
        // column (see providerDesktop.ts) instead of stretching full width.
        // lg:-only, so mobile — and every customer/admin viewport — is untouched.
        isProvider && !isAdmin && "lg:mx-auto lg:max-w-2xl lg:border-x lg:border-border/70"
      )}
    >
      <div className="flex items-center justify-around py-2 px-2">
        {navItems.map(({ icon: Icon, label, path, badge }) => {
          const isActive = location.pathname === path;
          return (
            <motion.button
              key={path}
              onClick={() => navigate(path)}
              whileTap={{ scale: 0.92 }}
              className={cn(
                "flex flex-1 min-w-0 flex-col items-center gap-0.5 px-1 py-1.5 rounded-xl transition-colors duration-200 relative",
                isActive ? "text-accent" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {isActive && (
                <motion.div
                  layoutId="navPill"
                  className="absolute inset-0 rounded-xl bg-accent/10"
                  transition={{ type: "spring", stiffness: 380, damping: 32 }}
                />
              )}
              <div className="relative">
                <motion.div
                  animate={{ scale: isActive ? 1.1 : 1 }}
                  transition={{ type: "spring", stiffness: 400, damping: 25 }}
                >
                  <Icon className="h-5 w-5" strokeWidth={isActive ? 2.5 : 1.5} />
                </motion.div>
                {badge && badge > 0 ? (
                  <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 flex items-center justify-center rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold">
                    {badge > 9 ? "9+" : badge}
                  </span>
                ) : null}
              </div>
              <span className="max-w-full truncate text-[10px] font-medium">{label}</span>
            </motion.button>
          );
        })}
      </div>
    </nav>
  );
}
