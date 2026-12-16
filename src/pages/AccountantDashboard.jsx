import { useSectionRoute } from '../routes/sections';
import NotificationsPanel from '../notifications/NotificationsPanel';
import React from 'react';
import DashboardLayout from '../components/layouts/DashboardLayout';
import { useT } from '../i18n/I18nContext';
import FinancialSummary from '../components/accountant/FinancialSummary';
import TransactionsTable from '../components/accountant/TransactionsTable';
import StockMovementsPanel from '../components/accountant/StockMovementsPanel';
import ReleaseNotes from '../components/manager/ReleaseNotes';
import ClosureHistory from '../components/common/ClosureHistory';
import CustomerList from '../components/cashier/CustomerList';
import CEODashboardHome from '../components/ceo/DashboardHome';
import CustomerStatsPanel from '../components/manager/CustomerStatsPanel';
import BusinessAnalyticsPanel from '../components/manager/BusinessAnalyticsPanel';
import PendingInvoicesPanel from '../components/manager/PendingInvoicesPanel';
import BelowMinPriceSurveillance from '../components/common/BelowMinPriceSurveillance';
import { LineChartOutlined, AlertOutlined, BankOutlined, BarChartOutlined, CarOutlined, CompassOutlined, ExclamationCircleOutlined, FileDoneOutlined, FileTextOutlined, ProfileOutlined, RiseOutlined, TeamOutlined } from '@ant-design/icons';

// Navigation groupée : chaque section se déplie / replie dans la barre latérale.
const sidebarItems = [
  {
    id: 'grp_pilotage',
    labelKey: 'nav.group.pilotage',
    icon: CompassOutlined,
    children: [
      { id: 'summary', labelKey: 'nav.summary', icon: BarChartOutlined },
      { id: 'strategic', labelKey: 'nav.strategic', icon: RiseOutlined },
    ],
  },
  {
    id: 'grp_flux',
    labelKey: 'nav.group.sales',
    icon: FileDoneOutlined,
    children: [
      { id: 'transactions', label: 'Transactions', icon: FileDoneOutlined },
      { id: 'pending_invoices', labelKey: 'nav.pending_invoices', icon: ExclamationCircleOutlined },
      { id: 'price_surveillance', labelKey: 'nav.price_surveillance', icon: AlertOutlined },
      { id: 'movements', labelKey: 'nav.movements', icon: CarOutlined },
    ],
  },
  {
    id: 'grp_documents',
    labelKey: 'nav.group.finance',
    icon: BankOutlined,
    children: [
      { id: 'customers', label: 'Clients & Dépôts', icon: TeamOutlined },
      { id: 'customer_stats', label: 'Statistiques clients', icon: LineChartOutlined },
      { id: 'analytics', label: 'Analyses avancées', icon: BarChartOutlined },
      { id: 'reports', labelKey: 'nav.reports', icon: ProfileOutlined },
      { id: 'releases', labelKey: 'nav.releases', icon: FileTextOutlined },
    ],
  },
];

// Identifiants des onglets réellement présents dans ce menu : les widgets s'en
// servent pour n'afficher « Voir plus » que vers une page qui existe ici.
const availableTabs = sidebarItems.flatMap(node => node.children ? node.children.map(c => c.id) : [node.id]);

// Sections adressables pour ce rôle : une URL hors de cette liste retombe sur l'accueil.
const SECTIONS = [...availableTabs, 'notifications'];

const AccountantDashboard = () => {
  const t = useT();
  const [activeTab, setActiveTab] = useSectionRoute(SECTIONS, 'summary');

  const titles = { 
    summary: t('s.resume_financier'), 
    strategic: t('s.vue_strategique'),
    transactions: t('s.historique_des_transactions'),
    pending_invoices: t('s.suivi_des_factures'),
    movements: t('s.mouvements_de_stock_2'),
    customers: 'Clients & État des Dépôts',
    customer_stats: 'Statistiques clients',
    analytics: 'Analyses avancées (Articles, Caissiers, Périodes)',
    reports: t('s.liste_des_bilans_de_caisse'),
    releases: t('s.bons_de_sortie_marchandises'),
  };
  const subtitles = { 
    notifications: t('s.tout_ce_qui_vous_concerne'),
    summary: t('s.apercu_de_la_performance_financiere'), 
    strategic: t('s.performances_globales_stocks_et_analyse_du_c'),
    transactions: t('s.details_de_toutes_les_transactions'),
    pending_invoices: t('s.suivi_des_factures_impayees_et_non_livrees'),
    price_surveillance: 'Surveiller les factures dont des articles ont été vendus sous le prix minimum',
    movements: 'Entrées fournisseurs et transferts inter-magasins avec prix d\'achat',
    customers: 'Consultation en temps réel des comptes clients, dépôts disponibles et dépôts utilisés',
    customer_stats: 'Achats, montants, panier moyen, fréquence, articles préférés, créances et segmentation des clients',
    analytics: 'Statistiques par article (rotation & dormants), classement par caissier et comparaison de périodes',
    reports: t('s.historique_des_clotures_journalieres_par_cai'),
    releases: t('s.suivi_et_export_des_sorties_marchandises'),
  };

  return (
    <DashboardLayout
      items={sidebarItems.map(g => ({ ...g, label: g.labelKey ? t(g.labelKey) : g.label, children: g.children?.map(c => ({ ...c, label: c.labelKey ? t(c.labelKey) : c.label })) }))}
      activeItem={activeTab}
      onItemClick={setActiveTab}
      title={['customers', 'customer_stats', 'analytics', 'transactions'].includes(activeTab) ? titles[activeTab] : t(`nav.${activeTab}`)}
      subtitle={subtitles[activeTab]}
    >
      <div className="animate-fade-in min-h-[600px]">
        {activeTab === 'summary' && <FinancialSummary onNavigate={setActiveTab} availableTabs={availableTabs} />}
        {activeTab === 'strategic' && <CEODashboardHome onNavigate={setActiveTab} availableTabs={availableTabs} />}
        {activeTab === 'transactions' && <TransactionsTable />}
        {activeTab === 'pending_invoices' && <PendingInvoicesPanel />}
        {activeTab === 'price_surveillance' && <BelowMinPriceSurveillance />}
        {activeTab === 'movements' && <StockMovementsPanel />}
        {activeTab === 'customers' && <CustomerList />}
        {activeTab === 'customer_stats' && <CustomerStatsPanel />}
        {activeTab === 'analytics' && <BusinessAnalyticsPanel />}
        {activeTab === 'reports' && <ClosureHistory />}
        {activeTab === 'releases' && <ReleaseNotes />}
      </div>
      {activeTab === 'notifications' && <NotificationsPanel />}
    </DashboardLayout>
  );
};

export default AccountantDashboard;
