import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LangProvider, useLang } from "@/contexts/LangContext";
import { AuthProvider } from "@/contexts/AuthContext";
import { BottomNav } from "@/components/layout/BottomNav";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AdminRoute } from "@/components/AdminRoute";
import { NameGate } from "@/components/NameGate";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { ProviderIdGuard } from "@/components/ProviderIdGuard";
import { Suspense, lazy, useEffect } from "react";
import { BranchScope } from "@/components/branch/BranchScope";

const Index = lazy(() => import("./pages/Index"));
const Explore = lazy(() => import("./pages/Explore"));
const ProviderDetail = lazy(() => import("./pages/ProviderDetail"));
const ProviderBySlug = lazy(() => import("./pages/ProviderBySlug"));
const BookAppointment = lazy(() => import("./pages/BookAppointment"));
const CoursePage = lazy(() => import("./pages/CoursePage"));
const BookingConfirmed = lazy(() => import("./pages/BookingConfirmed"));
const Bookings = lazy(() => import("./pages/Bookings"));
const Favorites = lazy(() => import("./pages/Favorites"));
const Profile = lazy(() => import("./pages/Profile"));
const Settings = lazy(() => import("./pages/Settings"));
const Auth = lazy(() => import("./pages/Auth"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Install = lazy(() => import("./pages/Install"));
const Privacy = lazy(() => import("./pages/Privacy"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Admin = lazy(() => import("./pages/Admin"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Nearby = lazy(() => import("./pages/Nearby"));
const ProviderCalendar = lazy(() => import("./pages/ProviderCalendar"));
const Reviews = lazy(() => import("./pages/Reviews"));
const ProviderQrCode = lazy(() => import("./pages/ProviderQrCode"));
const ProviderCustomers = lazy(() => import("./pages/ProviderCustomers"));
const ProviderCustomerCard = lazy(() => import("./pages/ProviderCustomerCard"));
// One chunk for both staff pages: the slide between them must never suspend.
const StaffRoutes = lazy(() => import("./pages/StaffRoutes"));
// Academy instructors: same one-chunk-for-both-pages reason as StaffRoutes.
const InstructorRoutes = lazy(() => import("./pages/InstructorRoutes"));
const ProviderNotifications = lazy(() => import("./pages/ProviderNotifications"));
const Statistics = lazy(() => import("./pages/Statistics"));
const MonthlyReport = lazy(() => import("./pages/MonthlyReport"));

const queryClient = new QueryClient();

function PageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="w-8 h-8 rounded-full border-2 border-accent border-t-transparent animate-spin" />
    </div>
  );
}

function PageTitleUpdater() {
  const location = useLocation();
  const { t } = useLang();

  useEffect(() => {
    const routeTitles: Record<string, string> = {
      "/": `Ehjezly — ${t("home")}`,
      "/explore": `Ehjezly — ${t("explore")}`,
      "/nearby": `Ehjezly — ${t("nearbyTitle")}`,
      "/bookings": `Ehjezly — ${t("myBookings")}`,
      "/favorites": `Ehjezly — ${t("favorites")}`,
      "/profile": `Ehjezly — ${t("profile")}`,
      "/settings": `Ehjezly — ${t("settings")}`,
      "/auth": `Ehjezly — ${t("signIn")}`,
      "/notifications": `Ehjezly — ${t("notificationsLabel")}`,
      "/dashboard": `Ehjezly — ${t("dashboard")}`,
      "/calendar": `Ehjezly — ${t("bookingsCalendar")}`,
      "/admin": `Ehjezly — Admin`,
      "/booking-confirmed": `Ehjezly — ${t("bookingConfirmed")}`,
      "/privacy": `Ehjezly — ${t("privacyTitle")}`,
    };

    const base = location.pathname.split("/").slice(0, 2).join("/");
    document.title = routeTitles[location.pathname]
      || routeTitles[base]
      || "Ehjezly — הזמנת תורים";
  }, [location.pathname, t]);

  return null;
}

const App = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <LangProvider>
          <AuthProvider>
            <Toaster />
            <Sonner />
            <BrowserRouter>
              <PageTitleUpdater />
              <NameGate>
              <Suspense fallback={<PageLoader />}>
                <Routes>
                  <Route path="/" element={<ErrorBoundary><Index /></ErrorBoundary>} />
                  <Route path="/explore" element={<ErrorBoundary><Explore /></ErrorBoundary>} />
                  <Route path="/nearby" element={<ErrorBoundary><Nearby /></ErrorBoundary>} />
                  <Route path="/provider/:id" element={<ProviderIdGuard><ErrorBoundary><ProviderDetail /></ErrorBoundary></ProviderIdGuard>} />
                  <Route path="/provider/:id/book" element={<ProviderIdGuard subpath="/book"><ProtectedRoute><ErrorBoundary><BookAppointment /></ErrorBoundary></ProtectedRoute></ProviderIdGuard>} />
                  {/* An academy course, public like the provider page itself. */}
                  <Route path="/provider/:id/course/:courseId" element={<ProviderIdGuard subpath={(p) => `/course/${p.courseId ?? ""}`}><ErrorBoundary><CoursePage /></ErrorBoundary></ProviderIdGuard>} />
                  <Route path="/booking-confirmed" element={<ProtectedRoute><ErrorBoundary><BookingConfirmed /></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/bookings" element={<ProtectedRoute><ErrorBoundary><Bookings /></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/favorites" element={<ProtectedRoute><ErrorBoundary><Favorites /></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/profile" element={<ProtectedRoute><ErrorBoundary><BranchScope><Profile /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/settings" element={<ProtectedRoute><ErrorBoundary><BranchScope><Settings /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/auth" element={<ErrorBoundary><Auth /></ErrorBoundary>} />
                  <Route path="/reset-password" element={<ErrorBoundary><ResetPassword /></ErrorBoundary>} />
                  <Route path="/dashboard" element={<ProtectedRoute><ErrorBoundary><Dashboard /></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/calendar" element={<ProtectedRoute><ErrorBoundary><BranchScope><ProviderCalendar /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/reviews" element={<ProtectedRoute><ErrorBoundary><BranchScope><Reviews /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/qr-code" element={<ProtectedRoute><ErrorBoundary><BranchScope><ProviderQrCode /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/customers" element={<ProtectedRoute><ErrorBoundary><BranchScope><ProviderCustomers /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  {/* The client card. The customer's key travels in navigation state,
                      never in the URL (a walk-in's key holds their phone digits). */}
                  <Route path="/customers/card" element={<ProtectedRoute><ErrorBoundary><BranchScope><ProviderCustomerCard /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  {/* Provider team: /staff (roster) and /staff/:id ("new" creates),
                      routed inside StaffRoutes so the two slide over each other. */}
                  <Route path="/staff/*" element={<ProtectedRoute><ErrorBoundary><BranchScope><StaffRoutes /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  {/* Academy branches: /instructors (roster) and /instructors/:id ("new" creates). */}
                  <Route path="/instructors/*" element={<ProtectedRoute><ErrorBoundary><BranchScope><InstructorRoutes /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  {/* Provider WhatsApp settings. Distinct from /notifications,
                      which is the customer's notification feed. */}
                  <Route path="/notification-settings" element={<ProtectedRoute><ErrorBoundary><BranchScope><ProviderNotifications /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/statistics" element={<ProtectedRoute><ErrorBoundary><BranchScope><Statistics /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/monthly-report" element={<ProtectedRoute><ErrorBoundary><BranchScope><MonthlyReport /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/notifications" element={<ProtectedRoute><ErrorBoundary><BranchScope><Notifications /></BranchScope></ErrorBoundary></ProtectedRoute>} />
                  <Route path="/admin" element={<AdminRoute><ErrorBoundary><Admin /></ErrorBoundary></AdminRoute>} />
                  <Route path="/admin/providers" element={<AdminRoute><ErrorBoundary><Admin /></ErrorBoundary></AdminRoute>} />
                  <Route path="/admin/customers" element={<AdminRoute><ErrorBoundary><Admin /></ErrorBoundary></AdminRoute>} />
                  <Route path="/install" element={<ErrorBoundary><Install /></ErrorBoundary>} />
                  {/* Public on purpose: a Meta Business Verification reviewer
                      must reach the policy without an account. No guard. */}
                  <Route path="/privacy" element={<ErrorBoundary><Privacy /></ErrorBoundary>} />
                  {/* A provider's short link: /b-active. Every route above wins
                      over it (a static segment outranks a dynamic one), and
                      the database refuses their names as slugs. A new
                      top-level route must also go into TOP_LEVEL_ROUTE_SEGMENTS
                      and the reserved list — providerSlugRoute.test.ts checks. */}
                  <Route path="/:slug" element={<ErrorBoundary><ProviderBySlug /></ErrorBoundary>} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
              </NameGate>
              <BottomNav />
            </BrowserRouter>
          </AuthProvider>
        </LangProvider>
      </TooltipProvider>
    </QueryClientProvider>
  </ErrorBoundary>
);

export default App;
