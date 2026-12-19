import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { StoreProvider, useStore } from "@/store";
import { Sidebar } from "@/components/Sidebar";
import { TopBar } from "@/components/TopBar";
import { IntroAnimation } from "@/components/IntroAnimation";
import { AIAssistant } from "@/components/AIAssistant";
import { DashboardView } from "@/views/DashboardView";
import { PosView } from "@/views/PosView";
import { BillingView } from "@/views/BillingView";
import { CustomersView } from "@/views/CustomersView";
import { ExpensesView } from "@/views/ExpensesView";
import { InventoryView } from "@/views/InventoryView";
import { SuppliersView } from "@/views/SuppliersView";
import { PaymentsView } from "@/views/PaymentsView";
import { ProfitLossView } from "@/views/ProfitLossView";
import { ReportsView } from "@/views/ReportsView";
import { BackupView } from "@/views/BackupView";
import { OwnerDashboardView } from "@/views/OwnerDashboardView";
import { InsightsView } from "@/views/InsightsView";
import { SettingsView } from "@/views/SettingsView";
import { StaffView } from "@/views/StaffView";
import { GstView } from "@/views/GstView";
import { TablesKotView } from "@/views/TablesKotView";
import ExciseView from "@/views/ExciseTabsView";
import BankStatementView from "@/views/BankTabsView";
import DataExportView from "@/views/DataExportView";
import ActivityLogView from "@/views/ActivityLogView";
import { SalesReturnView } from "@/views/SalesReturnView";
import { StockAuditView } from "@/views/StockAuditView";
import { CocktailsView } from "@/views/CocktailsView";
import { HappyHourView } from "@/views/HappyHourView";
import { ComplimentaryView } from "@/views/ComplimentaryView";
import { CancelledItemsView } from "@/views/CancelledItemsView";
import { PrivacyView } from "@/views/PrivacyView";
import { MenuItemsView } from "@/views/MenuItemsView";
import { LiquorLinkView } from "@/views/LiquorLinkView";
import { PlanProvider, usePlan, UpgradeDialog, LockedFeature, type FeatureId } from "@/lib/plan";
import { CustomerModal } from "@/modals/CustomerModal";
import { BeerModal } from "@/modals/BeerModal";
import { SupplierModal } from "@/modals/SupplierModal";
import { PaymentModal } from "@/modals/PaymentModal";
import { ExpenseModal } from "@/modals/ExpenseModal";
import { PurchaseModal } from "@/modals/PurchaseModal";
import { InvoiceViewModal } from "@/modals/InvoiceViewModal";
import { GstInvoiceSync } from "@/components/gst/GstInvoiceSync";
import { RoleProvider, RoleGuard } from "@/components/RoleGuard";

export const Route = createFileRoute("/_authenticated/")({
  head: () => ({
    meta: [
      { title: "TapTrack • Beer Bar POS, Billing & Business Tracker" },
      {
        name: "description",
        content:
          "TapTrack runs your beer bar: POS, GST billing, keg inventory, customers, expenses, payments, profit & loss and insights in one dashboard.",
      },
      { property: "og:title", content: "TapTrack • Beer Bar POS, Billing & Business Tracker" },
      {
        property: "og:description",
        content:
          "POS, GST invoices, keg inventory, customer tabs, expenses and profit tracking for your beer bar — all in one place.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const VIEW_FEATURE: Partial<Record<string, FeatureId>> = {
  expenses: "expenses",
  profitloss: "profit",
  insights: "insights",
};

function AppContent() {
  const { currentView, navigate } = useStore();
  const { hasFeature } = usePlan();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    const feature = VIEW_FEATURE[currentView];
    if (feature && !hasFeature(feature)) navigate('dashboard');
  }, [currentView, hasFeature, navigate]);

  const views: Record<string, React.ReactNode> = {
    dashboard: <DashboardView />,
    pos: <RoleGuard module="pos"><PosView /></RoleGuard>,
    billing: <RoleGuard module="billing"><BillingView /></RoleGuard>,
    customers: <RoleGuard module="customers"><CustomersView /></RoleGuard>,
    expenses: <RoleGuard module="expenses"><ExpensesView /></RoleGuard>,
    inventory: <RoleGuard module="inventory"><InventoryView /></RoleGuard>,
    suppliers: <RoleGuard module="suppliers"><SuppliersView /></RoleGuard>,
    payments: <RoleGuard module="payments"><PaymentsView /></RoleGuard>,
    profitloss: <RoleGuard module="profitloss"><ProfitLossView /></RoleGuard>,
    reports: <RoleGuard module="reports"><ReportsView /></RoleGuard>,
    backup: <RoleGuard module="backup"><BackupView /></RoleGuard>,
    owner: <RoleGuard module="owner"><OwnerDashboardView /></RoleGuard>,
    insights: <RoleGuard module="insights"><InsightsView /></RoleGuard>,
    settings: <RoleGuard module="settings"><SettingsView /></RoleGuard>,
    staff: <RoleGuard module="staff"><StaffView /></RoleGuard>,
    gst: <RoleGuard module="gst"><GstView /></RoleGuard>,
    tableskot: <TablesKotView />,
    excise: <ExciseView />,
    bank: <RoleGuard module="bank"><BankStatementView /></RoleGuard>,
    export: <RoleGuard module="export"><DataExportView /></RoleGuard>,
    activity: <RoleGuard module="activity"><ActivityLogView /></RoleGuard>,
    returns: <RoleGuard module="returns"><SalesReturnView /></RoleGuard>,
    stockaudit: <RoleGuard module="stockaudit"><StockAuditView /></RoleGuard>,
    cocktails: <RoleGuard module="cocktails"><CocktailsView /></RoleGuard>,
    happyhour: <RoleGuard module="happyhour"><HappyHourView /></RoleGuard>,
    complimentary: <RoleGuard module="complimentary"><ComplimentaryView /></RoleGuard>,
    cancels: <RoleGuard module="cancels"><CancelledItemsView /></RoleGuard>,
    privacy: <RoleGuard module="privacy"><PrivacyView /></RoleGuard>,
    menu: <RoleGuard module="menu"><MenuItemsView /></RoleGuard>,
    liquorlink: <RoleGuard module="liquorlink"><LiquorLinkView /></RoleGuard>,
  };

  const gate = VIEW_FEATURE[currentView];
  const content = gate && !hasFeature(gate) ? <LockedFeature feature={gate} /> : views[currentView];

  return (
    <div data-view={currentView} className="flex h-dvh overflow-hidden bg-zinc-950 text-zinc-200">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex-1 flex flex-col overflow-hidden relative z-0 isolate">
        <TopBar onMenuClick={() => setSidebarOpen(true)} />
        <main className="flex-1 min-h-0 overflow-y-auto scrollbar-thin p-4 md:p-6 overscroll-contain">
          {content}
        </main>
      </div>

      <CustomerModal />
      <BeerModal />
      <SupplierModal />
      <PaymentModal />
      <ExpenseModal />
      <PurchaseModal />
      <InvoiceViewModal />
      <AIAssistant />
      <UpgradeDialog />
      <GstInvoiceSync />
    </div>
  );
}

function Index() {
  const [mounted, setMounted] = useState(false);
  const [showIntro, setShowIntro] = useState(false);

  useEffect(() => {
    setMounted(true);
    try {
      if (!sessionStorage.getItem("introPlayed")) {
        setShowIntro(true);
      }
    } catch {
      setShowIntro(true);
    }
  }, []);

  const handleIntroFinish = () => {
    try {
      sessionStorage.setItem("introPlayed", "1");
    } catch {
      /* noop */
    }
    setShowIntro(false);
  };

  if (!mounted) {
    return <div className="min-h-screen bg-zinc-950" />;
  }

  return (
    <PlanProvider>
    <RoleProvider>
    <StoreProvider>
      {showIntro && <IntroAnimation onFinish={handleIntroFinish} />}
      <AppContent />
    </StoreProvider>
    </RoleProvider>
    </PlanProvider>
  );
}
