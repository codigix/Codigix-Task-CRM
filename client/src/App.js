import React, { useState, useEffect, lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, useNavigate, useLocation, Navigate, useParams } from 'react-router-dom';
import './App.css';
import { AuthProvider } from './context/AuthContext';
import { useAuth } from './hooks/useAuth';
import ChatNotifier from './components/common/ChatNotifier';
import ProtectedRoute from './components/common/ProtectedRoute';
import DepartmentRoute from './components/common/DepartmentRoute';
import LoginPage from './components/common/LoginPage';
import SignupPage from './components/common/SignupPage';
import Layout from './components/common/Layout';
// The IT and all other department calendars share one implementation.
import { isManagerUser, canSeeEffort } from './utils/access';

// Pages load on demand: only the page being opened is downloaded, not the whole app.
const SalesPipelinePage = lazy(() => import('./components/sales/flow/SalesPipelinePage'));
const SalesRecordPage = lazy(() => import('./components/sales/flow/SalesRecordPage'));
const QuotationEditorPage = lazy(() => import('./components/sales/flow/QuotationEditorPage'));
const QuotationRegisterPage = lazy(() => import('./components/sales/flow/QuotationRegisterPage'));
const SalesAgendaPage = lazy(() => import('./components/sales/flow/SalesAgendaPage'));
const SalesSettingsPage = lazy(() => import('./components/sales/flow/SalesSettingsPage'));
const SalesHomePage = lazy(() => import('./components/sales/flow/SalesDashboardPage'));
const SalesCustomersPage = lazy(() => import('./components/sales/flow/CustomersPage'));
const CustomerRecordPage = lazy(() => import('./components/sales/flow/CustomerRecordPage'));
const SalesInvoiceListPage = lazy(() => import('./components/sales/flow/InvoiceListPage'));
const SalesInvoicePage = lazy(() => import('./components/sales/flow/InvoicePage'));
const SalesPaymentsPage = lazy(() => import('./components/sales/flow/PaymentsPage'));
const SalesTeamPage = lazy(() => import('./components/sales/flow/SalesTeamPage'));
const SalesDeskTargetsPage = lazy(() => import('./components/sales/flow/SalesTargetsPage'));
const SalesDeskReportsPage = lazy(() => import('./components/sales/flow/SalesReportsPage'));
const SalesDeskDistributionPage = lazy(() => import('./components/sales/flow/LeadDistributionPage'));
const SalesProposalListPage = lazy(() => import('./components/sales/flow/ProposalListPage'));
const ProposalBuilderPage = lazy(() => import('./components/sales/flow/ProposalBuilderPage'));
const SSOLogin = lazy(() => import('./components/common/SSOLogin'));
const SalesDashboard = lazy(() => import('./components/sales/SalesDashboard'));
const ProjectsDashboard = lazy(() => import('./components/common/ProjectsDashboard'));
const ProjectDetailsPage = lazy(() => import('./components/common/ProjectDetailsPage'));
const ContactsPage = lazy(() => import('./components/common/ContactsPage'));
const LandingPage = lazy(() => import('./components/landing/LandingPage'));
const PrivacyPolicyPage = lazy(() => import('./components/landing/PrivacyPolicyPage'));
const OpenTaskRedirect = lazy(() => import('./components/common/OpenTaskRedirect'));
const CrmCompaniesPage = lazy(() => import('./components/common/CrmCompaniesPage'));
const AddCompanyPage = lazy(() => import('./components/common/AddCompanyPage'));
const CrmDealsPage = lazy(() => import('./components/sales/CrmDealsPage'));
const CrmLeadsPage = lazy(() => import('./components/sales/CrmLeadsPage'));
const CrmPipelinePage = lazy(() => import('./components/sales/CrmPipelinePage'));
const CrmCampaignPage = lazy(() => import('./components/common/CrmCampaignPage'));
const CrmProjectsPage = lazy(() => import('./components/common/CrmProjectsPage'));
const CompanyDetailsPage = lazy(() => import('./components/common/CompanyDetailsPage'));
const VideoCallPage = lazy(() => import('./components/common/VideoCallPage'));
const ITTasksPage = lazy(() => import('./components/it/ITTasksPage'));
const ITKanbanPage = lazy(() => import('./components/it/ITKanbanPage'));
const MarketingKanbanPage = lazy(() => import('./components/marketing/MarketingKanbanPage'));
const ITAnalyticsPage = lazy(() => import('./components/it/ITAnalyticsPage'));
const ITActivitiesPage = lazy(() => import('./components/it/ITActivitiesPage'));
const ITUploadDocumentPage = lazy(() => import('./components/it/ITUploadDocumentPage'));
const ITFileManagerPage = lazy(() => import('./components/it/ITFileManagerPage'));
const ITCalendarPage = lazy(() => import('./components/common/TeamCalendar'));
const ITNotesPage = lazy(() => import('./components/it/ITNotesPage'));
const ITTesterDashboard = lazy(() => import('./components/it/ITTesterDashboard'));
const ITEmployeeDashboard = lazy(() => import('./components/it/ITEmployeeDashboard'));
const CreateNotePage = lazy(() => import('./components/common/CreateNotePage'));
const HRAttendance = lazy(() => import('./components/hr/HRAttendance'));
const ITChatPage = lazy(() => import('./components/it/ITChatPage'));
const AudioCallPage = lazy(() => import('./components/common/AudioCallPage'));
const CallHistoryPage = lazy(() => import('./components/common/CallHistoryPage'));
const CalendarPage = lazy(() => import('./components/common/TeamCalendar'));
const EmailPage = lazy(() => import('./components/common/EmailPage'));
const TodoPage = lazy(() => import('./components/common/TodoPage'));
const TasksPage = lazy(() => import('./components/common/TasksPage'));
const ProposalsPage = lazy(() => import('./components/common/ProposalsPage'));
const ContractsPage = lazy(() => import('./components/common/ContractsPage'));
const NotesPage = lazy(() => import('./components/it/ITNotesPage'));
const FileManagerPage = lazy(() => import('./components/common/FileManagerPage'));
const SocialFeedPage = lazy(() => import('./components/common/SocialFeedPage'));
const KanbanPage = lazy(() => import('./components/common/KanbanPage'));
const InvoicesPage = lazy(() => import('./components/common/InvoicesPage'));
const PaymentsPage = lazy(() => import('./components/common/PaymentsPage'));
const PaymentDetailsPage = lazy(() => import('./components/common/PaymentDetailsPage'));
const SuperAdminDashboard = lazy(() => import('./components/super-admin/SuperAdminDashboard'));
const Companies = lazy(() => import('./components/common/Companies'));
const Subscriptions = lazy(() => import('./components/super-admin/Subscriptions'));
const Packages = lazy(() => import('./components/super-admin/Packages'));
const Domain = lazy(() => import('./components/super-admin/Domain'));
const PurchaseTransaction = lazy(() => import('./components/super-admin/PurchaseTransaction'));
const EstimationsPage = lazy(() => import('./components/common/EstimationsPage'));
const ActivitiesPage = lazy(() => import('./components/common/ActivitiesPage'));
const FollowupsPage = lazy(() => import('./components/common/FollowupsPage'));
const MeetingsPage = lazy(() => import('./components/meetings/MeetingsPage'));
const AnalyticsPage = lazy(() => import('./components/common/AnalyticsPage'));
const WorkloadReportPage = lazy(() => import('./components/common/WorkloadReportPage'));
const UniversalKanbanPage = lazy(() => import('./components/common/UniversalKanbanPage'));
const LeadReport = lazy(() => import('./components/sales/LeadReport'));
const DealReport = lazy(() => import('./components/sales/DealReport'));
const ContactReportsPage = lazy(() => import('./components/common/ContactReportsPage'));
const CompanyReportsPage = lazy(() => import('./components/common/CompanyReportsPage'));
const ProjectReportsPage = lazy(() => import('./components/common/ProjectReportsPage'));
const TaskReportsPage = lazy(() => import('./components/common/TaskReportsPage'));
const ContactDetailsPage = lazy(() => import('./components/common/ContactDetailsPage'));
const RolesPermissionsPage = lazy(() => import('./components/common/RolesPermissionsPage'));
const DeleteAccountRequestPage = lazy(() => import('./components/common/DeleteAccountRequestPage'));
const MembershipPlansPage = lazy(() => import('./components/super-admin/MembershipPlansPage'));
const MembershipAddonsPage = lazy(() => import('./components/super-admin/MembershipAddonsPage'));
const MembershipTransactionsPage = lazy(() => import('./components/super-admin/MembershipTransactionsPage'));
const PagesPage = lazy(() => import('./components/common/PagesPage'));
const AllBlogsPage = lazy(() => import('./components/marketing/AllBlogsPage'));
const BlogCategoriesPage = lazy(() => import('./components/marketing/BlogCategoriesPage'));
const BlogCommentsPage = lazy(() => import('./components/marketing/BlogCommentsPage'));
const BlogTagsPage = lazy(() => import('./components/marketing/BlogTagsPage'));
const ManageUsersPage = lazy(() => import('./components/common/ManageUsersPage'));
const RolePermissionsDetailPage = lazy(() => import('./components/common/RolePermissionsDetailPage'));
const TaskDetailsPage = lazy(() => import('./components/common/TaskDetailsPage'));
const LeadDetailsPage = lazy(() => import('./components/sales/LeadDetailsPage'));
const LeadDistributionPage = lazy(() => import('./components/sales/LeadDistributionPage'));
const DealsKanbanBoard = lazy(() => import('./components/sales/DealsKanbanBoard'));
const DealDetailsPage = lazy(() => import('./components/sales/DealDetailsPage'));
const QuotationsPage = lazy(() => import('./components/sales/QuotationsPage'));
const CustomersPage = lazy(() => import('./components/common/CustomersPage'));
const SalesTargetsPage = lazy(() => import('./components/sales/SalesTargetsPage'));
const PerformancePage = lazy(() => import('./components/sales/PerformancePage'));
const CommissionPage = lazy(() => import('./components/sales/CommissionPage'));
const NotificationsPage = lazy(() => import('./components/common/NotificationsPage'));
const BacklogPage = lazy(() => import('./components/common/BacklogPage'));
const AdminDashboard = lazy(() => import('./components/common/AdminDashboard'));
const ProfileSettingsPage = lazy(() => import('./components/common/ProfileSettingsPage'));
const DepartmentsPage = lazy(() => import('./components/common/DepartmentsPage'));
const AutomationRulesPage = lazy(() => import('./components/common/AutomationRulesPage'));
const SeoGmbPage = lazy(() => import('./components/seo-gmb/SeoGmbPage'));
const RevenueForecastPage = lazy(() => import('./components/sales/RevenueForecastPage'));
const MarketingDashboard = lazy(() => import('./components/marketing/MarketingDashboard'));
const SeoGmbProjectsPage = lazy(() => import('./components/seo-gmb/SeoGmbProjectsPage'));
const SeoGmbProjectSetupPage = lazy(() => import('./components/seo-gmb/SeoGmbProjectSetupPage'));
const SeoGmbWebsiteAuditPage = lazy(() => import('./components/seo-gmb/SeoGmbWebsiteAuditPage'));
const SeoGmbKeywordManagementPage = lazy(() => import('./components/seo-gmb/SeoGmbKeywordManagementPage'));
const SeoGmbOnPageSeoPage = lazy(() => import('./components/seo-gmb/SeoGmbOnPageSeoPage'));
const SeoGmbContentMarketingPage = lazy(() => import('./components/seo-gmb/SeoGmbContentMarketingPage'));
const SeoGmbOffPageSeoPage = lazy(() => import('./components/seo-gmb/SeoGmbOffPageSeoPage'));
const SeoGmbGmbProfilePage = lazy(() => import('./components/seo-gmb/SeoGmbGmbProfilePage'));
const SeoGmbGoogleIntegrationsPage = lazy(() => import('./components/seo-gmb/SeoGmbGoogleIntegrationsPage'));
const SeoGmbRankTrackingPage = lazy(() => import('./components/seo-gmb/SeoGmbRankTrackingPage'));
const SeoGmbReportsPage = lazy(() => import('./components/seo-gmb/SeoGmbReportsPage'));
const SeoGmbDocumentsPage = lazy(() => import('./components/seo-gmb/SeoGmbDocumentsPage'));
const SeoGmbAutomationPage = lazy(() => import('./components/seo-gmb/SeoGmbAutomationPage'));
const SeoGmbGeoOptimizationPage = lazy(() => import('./components/seo-gmb/SeoGmbGeoOptimizationPage'));
const SeoGmbAiContentGenerationPage = lazy(() => import('./components/seo-gmb/SeoGmbAiContentGenerationPage'));
const SeoGmbPredictiveAnalysisPage = lazy(() => import('./components/seo-gmb/SeoGmbPredictiveAnalysisPage'));
const SeoGmbLocationIntelligencePage = lazy(() => import('./components/seo-gmb/SeoGmbLocationIntelligencePage'));
const ITTeamsPage = lazy(() => import('./components/it/ITTeamsPage'));
const ITManagerDashboard = lazy(() => import('./components/it/ITManagerDashboard'));
const ITTicketAssignmentsPage = lazy(() => import('./components/it/ITTicketAssignmentsPage'));
const ITBugTrackingPage = lazy(() => import('./components/it/ITBugTrackingPage'));
const ITTestCasesPage = lazy(() => import('./components/it/ITTestCasesPage'));
const ITRepositoriesPage = lazy(() => import('./components/it/ITRepositoriesPage'));
const HRDashboard = lazy(() => import('./components/hr/HRDashboard'));
const HREmployees = lazy(() => import('./components/hr/HREmployees'));
const HRRecruitment = lazy(() => import('./components/hr/HRRecruitment'));
const HRPerformance = lazy(() => import('./components/hr/HRPerformance'));
const HRPayroll = lazy(() => import('./components/hr/HRPayroll'));
const EmployeeMonthlyReport = lazy(() => import('./components/common/EmployeeMonthlyReport'));
const RegistrationRequestsPage = lazy(() => import('./components/hr/RegistrationRequestsPage'));
const PageLoading = () => (<div style={{ padding: 32, color: '#64748b', fontSize: 14 }}>Loading…</div>);





// Shared modules across departments
const SHARED_MODULES = [
  'calendar', 'tasks', 'followups', 'analytics', 'reports', 
  'dashboard', 'list', 'details', 'kanban', 'quotations', 
  'customers', 'targets', 'performance', 'commission', 'leads-distribution',
  'contacts', 'companies', 'campaign', 'contracts',
  'estimations', 'invoices', 'payments', 'activities', 'chat',
  'video-call', 'audio-call', 'call-history', 'email', 'todo', 
  'notes', 'file-manager', 'social-feed', 'seo-gmb', 'registration-requests'
];

const DEPARTMENTS = ['deals', 'leads', 'projects', 'sales', 'super-admin', 'marketing', 'it', 'seo-gmb', 'hr'];

const routeMap = {
  '/': 'dashboard-router',
  ...DEPARTMENTS.reduce((acc, dept) => {
    SHARED_MODULES.forEach(module => {
      acc[`/${dept}/${module}`] = module === 'dashboard' ? `${dept}-dashboard` : module;
    });
    return acc;
  }, {}),
  
  // Custom overrides for mapping
  '/deals/dashboard': 'deals-dashboard',
  '/leads/dashboard': 'leads-dashboard',
  '/sales/dashboard': 'sales-dashboard',
  '/projects/dashboard': 'projects-dashboard',
  '/deals/list': 'deals-list',
  '/leads/list': 'leads',
  '/projects/list': 'projects',
  '/projects/details': 'project-details',
  '/deals/kanban': 'deals-kanban',
  '/sales/targets': 'sales-targets',
  '/sales/reports': 'sales-reports',
  
  // Specific routes
  '/deals/deal/:id': 'deal-details',
  '/leads/lead/:id': 'lead-details',
  '/lead/:id': 'lead-details',
  '/task/:taskId': 'task-details',
  '/payment/:invoiceId': 'payment-details',
  
  // Global / Shared
  '/notifications': 'notifications',
  '/profile-settings': 'profile-settings',
  '/departments': 'departments',
  '/automation-rules': 'automation-rules',
  '/contacts': 'contacts',
  '/contact-details': 'contact-details',
  '/companies': 'companies',
  '/add-company': 'add-company',
  '/company-details': 'company-details',
  '/pipeline': 'pipeline',
  '/campaign': 'campaign',
  '/estimations': 'estimations',
  '/it/chat': 'it-chat',
  '/it/teams': 'it-teams',
  '/it/repositories': 'it-repositories',
  '/it/it-manager-dashboard': 'it-manager-dashboard',
  '/seo-gmb/dashboard': 'dashboard',
  '/seo-gmb/projects': 'projects',
  '/seo-gmb/project-setup': 'project-setup',
  '/seo-gmb/website-audit': 'website-audit',
  '/seo-gmb/keyword-management': 'keyword-management',
  '/seo-gmb/on-page-seo': 'on-page-seo',
  '/seo-gmb/content-marketing': 'content-marketing',
  '/seo-gmb/off-page-seo': 'off-page-seo',
  '/seo-gmb/gmb-profile': 'gmb-profile',
  '/seo-gmb/google-posts': 'google-posts',
  '/seo-gmb/customer-engagement': 'customer-engagement',
  '/seo-gmb/media-management': 'media-management',
  '/seo-gmb/local-seo': 'local-seo',
  '/seo-gmb/google-integrations': 'google-integrations',
  '/seo-gmb/rank-tracking': 'rank-tracking',
  '/seo-gmb/tasks': 'tasks',
  '/seo-gmb/reports': 'reports',
  '/seo-gmb/documents': 'documents',
  '/seo-gmb/automation': 'automation',
  '/seo-gmb/profile-settings': 'profile-settings',
  '/seo-gmb/geo-optimization': 'geo-optimization',
  '/seo-gmb/ai-content-generation': 'ai-content-generation',
  '/seo-gmb/predictive-analysis': 'predictive-analysis',
  '/seo-gmb/location-intelligence': 'location-intelligence',

  '/video-call': 'video-call',
  '/audio-call': 'audio-call',
  '/call-history': 'call-history',
  '/email': 'email',
  '/todo': 'todo',
  '/tasks': 'tasks',
  '/proposals': 'proposals',
  '/contracts': 'contracts',
  '/notes': 'notes',
  '/file-manager': 'file-manager',
  '/social-feed': 'social-feed',
  '/kanban': 'kanban',
  '/invoices': 'invoices',
  '/payments': 'payments',
  '/activities': 'activities',
  '/followups': 'followups',
  '/analytics': 'analytics',
  '/lead-report': 'lead-report',
  '/deal-report': 'deal-report',
  '/contact-report': 'contact-report',
  '/company-report': 'company-report',
  '/project-report': 'project-report',
  '/task-report': 'task-report',
  '/manage-users': 'manage-users',
  '/roles-permissions': 'roles-permissions',
  '/role-permissions-detail': 'role-permissions-detail',
  '/delete-request': 'delete-request',
  '/membership': 'membership',
  '/membership-plans': 'membership-plans',
  '/membership-addons': 'membership-addons',
  '/membership-transactions': 'membership-transactions',
  '/pages': 'pages',
  '/all-blogs': 'all-blogs',
  '/blog-categories': 'blog-categories',
  '/blog-comments': 'blog-comments',
  '/blog-tags': 'blog-tags',
  '/blog': 'blog',
  '/location': 'location',
  '/testimonials': 'testimonials',
  '/faq': 'faq',
  
  // Super Admin
  '/super-admin': 'super-admin',
  '/super-admin/companies': 'super-admin-companies',
  '/super-admin/subscriptions': 'super-admin-subscriptions',
  '/super-admin/packages': 'super-admin-packages',
  '/super-admin/domain': 'super-admin-domain',
  '/super-admin/purchase-transaction': 'super-admin-purchase-transaction',
  '/super-admin/registration-requests': 'super-admin-registration-requests',
  '/registration-requests': 'registration-requests',
};

// Admins land on the organisation-wide Admin overview; ?view=sales shows the Sales dashboard.
// The IT dashboard is chosen by the signed-in person's role, not by the words in the URL:
// a tester always gets the tester dashboard, whatever link they followed. Managers, admins and
// HR see the department dashboard; every other employee sees only their own work.
const ITDashboardForRole = () => {
  const { user } = useAuth();
  const role = String(user?.role || user?.role_name || '');
  if (role === 'Tester') return <ITTesterDashboard />;
  return isManagerUser(user) || canSeeEffort(user) ? <ITManagerDashboard /> : <ITEmployeeDashboard />;
};

const SalesOrAdminDashboard = () => {
  const { user } = useAuth();
  const role = String(user?.role || user?.role_name || '');
  const wantsSales = new URLSearchParams(window.location.search).get('view') === 'sales';
  const isAdmin = role === 'Admin' || role === 'Super Admin';
  return isAdmin && !wantsSales ? <AdminDashboard /> : <SalesHomePage />;
};

const DashboardRouter = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  
  useEffect(() => {
    if (!user) {
      navigate('/login');
      return;
    }

    const userNameValue = user.username || user.first_name || user.name || 'user';
    const username = userNameValue.toLowerCase().replace(/\s+/g, '-');
    
    const formatUrlSlug = (str) => {
      if (!str) return 'employee';
      return str.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    };
    const designation = user.role ? formatUrlSlug(user.role) : 'employee';

    const role = user.role || '';
    const dept = user.department || '';

    if (role === 'Super Admin') {
      navigate('/super-admin');
    } else if (dept.includes('Marketing')) {
      navigate(`/marketing/${designation}/${username}/dashboard`);
    } else if (dept.includes('SEO') || dept.includes('GMB')) {
      navigate(`/seo-gmb/${designation}/${username}/dashboard`);
    } else if (dept.includes('IT')) {
      navigate(`/it/${designation}/${username}/dashboard`);
    } else if (dept.includes('Account')) {
      navigate('/invoices');
    } else if (role.includes('HR')) {
      navigate(`/hr/${designation}/${username}/dashboard`);
    } else if (dept.includes('Sales') || dept.includes('Lead') || dept.includes('Deal')) {
      navigate(`/sales/${designation}/${username}/dashboard`);
    } else if (role === 'Admin' || role.includes('Sales') || role.includes('Lead') || role.includes('Deal')) {
      navigate(`/sales/${designation}/${username}/dashboard`);
    } else if (role.includes('SEO') || role.includes('GMB')) {
      navigate(`/seo-gmb/${designation}/${username}/dashboard`);
    } else if (role.includes('Marketing')) {
      navigate(`/marketing/${designation}/${username}/dashboard`);
    } else if (role.includes('IT')) {
      navigate(`/it/${designation}/${username}/dashboard`);
    } else if (role.includes('HR')) {
      navigate(`/hr/${designation}/${username}/dashboard`);
    } else {
      navigate(`/deals/${designation}/${username}/dashboard`);
    }
  }, [user, navigate]);

  return null;
};

// The Sales Daily Tasks page was removed; old links go to the Sales task board.
const SalesTasksRedirect = () => {
  const { designation, username } = useParams();
  return <Navigate to={`/sales/${designation}/${username}/kanban`} replace />;
};

// The old combined pipeline address: links with ?tab=deals go to Deals management, everything else to Leads management.
const SalesPipelineRedirect = () => {
  const { designation, username } = useParams();
  const q = new URLSearchParams(window.location.search);
  const page = q.get('tab') === 'deals' ? 'deals-management' : 'leads-management';
  q.delete('tab');
  const rest = q.toString();
  return <Navigate to={`/sales/${designation}/${username}/${page}${rest ? `?${rest}` : ''}`} replace />;
};

// The Approvals page was removed; old links go to Quotations.
const SalesApprovalsRedirect = () => {
  const { designation, username } = useParams();
  return <Navigate to={`/sales/${designation}/${username}/quotes`} replace />;
};

// Contacts now lives on the Customers & Contacts page.
const SalesContactsRedirect = () => {
  const { designation, username } = useParams();
  return <Navigate to={`/sales/${designation}/${username}/customers?tab=contacts`} replace />;
};

const NavigateToLead = () => {
  const { id } = useParams();
  const { user } = useAuth();
  
  if (!user) return <Navigate to="/login" replace />;
  
  const designation = user.role ? user.role.toLowerCase().replace(/\s+/g, '-') : 'employee';
  const username = user.name ? user.name.toLowerCase().replace(/\s+/g, '-') : 'user';
  
  return <Navigate to={`/leads/${designation}/${username}/lead/${id}`} replace />;
};

function AppContent() {
  const [selectedProjectId, setSelectedProjectId] = useState(null);
  const [selectedCompany, setSelectedCompany] = useState(null);
  const [selectedContactId, setSelectedContactId] = useState(null);
  const [selectedDealId, setSelectedDealId] = useState(null);
  const navigate = useNavigate();
  const location = useLocation();
  
  const getPageFromPath = (pathname) => {
    // Extract the last segment as the module name if it exists, since urls are /dept/designation/username/module
    const parts = pathname.split('/').filter(Boolean);
    const lastPart = parts[parts.length - 1];

    // Handle dynamic routes by stripping IDs
    const cleanPath = pathname.split('/').map(part => {
      if (/^\d+$/.test(part) || (part.length > 20 && part.includes('-'))) {
        return ':id';
      }
      return part;
    }).join('/');
    
    // Check specific routeMap first, else fallback to the last segment of the URL, else deals-dashboard
    return routeMap[cleanPath] || routeMap[pathname] || lastPart || 'deals-dashboard';
  };

  const currentPage = getPageFromPath(location.pathname);
  const isVideoCall = location.pathname.includes('/video-call');

  useEffect(() => {
    if (location.state?.company) {
      setSelectedCompany(location.state.company);
    }
  }, [location.state?.company]);

  const handleViewProjectDetails = (projectId) => {
    setSelectedProjectId(projectId);
    navigate('/projects/details');
  };

  const handleBackFromProjectDetails = () => {
    setSelectedProjectId(null);
    navigate('/projects/dashboard');
  };

  const handleViewCompanyDetails = (company) => {
    setSelectedCompany(company);
    navigate('/company-details');
  };

  const handleBackFromCompanyDetails = () => {
    setSelectedCompany(null);
    navigate('/companies');
  };

  const handleBackFromContactDetails = () => {
    setSelectedContactId(null);
    navigate('/contacts');
  };

  const handleViewDealDetails = (deal) => {
    setSelectedDealId(deal.id);
    navigate(`/deals/deal/${deal.id}`);
  };

  const handleBackFromDealDetails = () => {
    setSelectedDealId(null);
    navigate('/deals/kanban');
  };

  const handleNavigate = (page) => {
    // If it's already a path, use it directly
    if (page.startsWith('/')) {
      navigate(page);
      return;
    }
    const routePath = Object.keys(routeMap).find(path => routeMap[path] === page) || '/';
    navigate(routePath);
  };

  return (
    <>
    <ChatNotifier />
    <Layout
      currentPage={currentPage} 
      onNavigate={handleNavigate}
      hideSidebar={isVideoCall}
      hideHeader={isVideoCall}
    >
      <Suspense fallback={<PageLoading />}><Routes>
        <Route path="/" element={<DashboardRouter />} />
        <Route path="/dashboard" element={<DashboardRouter />} />
        <Route path="/deals/:designation/:username/dashboard" element={<SalesDashboard />} />
        <Route path="/deals/:designation/:username/kanban" element={<DealsKanbanBoard onDealClick={handleViewDealDetails} />} />
        <Route path="/deals/:designation/:username/analytics" element={<RevenueForecastPage />} />
        <Route path="/deals/:designation/:username/deal/:id" element={<LeadDetailsPage />} />
        <Route path="/sales/:designation/:username/dashboard" element={<SalesOrAdminDashboard />} />
        <Route path="/sales/quotations" element={<QuotationsPage />} />
        <Route path="/sales/:designation/:username/quotations" element={<QuotationsPage />} />
        <Route path="/sales/:designation/:username/customers" element={<SalesCustomersPage />} />
        <Route path="/sales/:designation/:username/customer/:id" element={<CustomerRecordPage />} />
        <Route path="/sales/:designation/:username/invoices" element={<SalesInvoiceListPage />} />
        <Route path="/sales/:designation/:username/invoice/:id" element={<SalesInvoicePage />} />
        <Route path="/sales/:designation/:username/payments" element={<SalesPaymentsPage />} />
        <Route path="/sales/:designation/:username/proposals" element={<Navigate to="quotes" replace />} />
        <Route path="/sales/:designation/:username/proposal/:id" element={<ProposalBuilderPage />} />
        <Route path="/sales/:designation/:username/targets" element={<SalesDeskTargetsPage />} />
        <Route path="/sales/:designation/:username/performance" element={<SalesTeamPage />} />
        <Route path="/sales/:designation/:username/commission" element={<SalesTeamPage mode="commission" />} />
        <Route path="/sales/:designation/:username/approvals" element={<SalesApprovalsRedirect />} />
        <Route path="/sales/:designation/:username/reports" element={<SalesDeskReportsPage />} />
        <Route path="/sales/:designation/:username/leads" element={<CrmLeadsPage />} />
        <Route path="/sales/:designation/:username/deals-list" element={<CrmDealsPage />} />
        <Route path="/sales/:designation/:username/contacts" element={<SalesContactsRedirect />} />
        <Route path="/sales/:designation/:username/distribution" element={<SalesDeskDistributionPage />} />
        <Route path="/sales/:designation/:username/followups" element={<FollowupsPage />} />
        <Route path="/sales/:designation/:username/activities" element={<ActivitiesPage />} />
        <Route path="/sales/:designation/:username/chat" element={<ITChatPage />} />
        {/* Sales flow: enquiry -> deal -> quotation -> won / lost / on hold */}
        <Route path="/sales/:designation/:username/leads-management" element={<SalesPipelinePage mode="leads" />} />
        <Route path="/sales/:designation/:username/deals-management" element={<SalesPipelinePage mode="deals" />} />
        <Route path="/sales/:designation/:username/pipeline" element={<SalesPipelineRedirect />} />
        <Route path="/sales/:designation/:username/enquiry/:id" element={<SalesRecordPage kind="lead" />} />
        <Route path="/sales/:designation/:username/opportunity/:id" element={<SalesRecordPage kind="deal" />} />
        <Route path="/sales/:designation/:username/quotation/:id" element={<QuotationEditorPage />} />
        <Route path="/sales/:designation/:username/quotes" element={<QuotationRegisterPage />} />
        <Route path="/sales/:designation/:username/agenda" element={<SalesAgendaPage />} />
        <Route path="/sales/:designation/:username/sales-settings" element={<SalesSettingsPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/profile-settings" element={<ProfileSettingsPage />} />
        <Route path="/departments" element={<DepartmentsPage />} />
        <Route path="/automation-rules" element={<AutomationRulesPage />} />
        <Route path="/leads/:designation/:username/dashboard" element={<SalesDashboard />} />
        <Route path="/projects/:designation/:username/dashboard" element={<ProjectsDashboard onViewProjectDetails={handleViewProjectDetails} onViewCompanyDetails={handleViewCompanyDetails} />} />
        <Route path="/projects/:designation/:username/details" element={<ProjectDetailsPage projectId={selectedProjectId} onBack={handleBackFromProjectDetails} />} />
        <Route path="/deals/:designation/:username/list" element={<CrmDealsPage />} />
        <Route path="/contacts" element={<ContactsPage />} />
        <Route path="/contact-details" element={<ContactDetailsPage contactId={selectedContactId} onBack={handleBackFromContactDetails} />} />
        <Route path="/companies" element={<CrmCompaniesPage />} />
        <Route path="/add-company" element={<AddCompanyPage />} />
        <Route path="/company-details" element={<CompanyDetailsPage company={selectedCompany} onBack={handleBackFromCompanyDetails} />} />
        <Route path="/leads/:designation/:username/list" element={<CrmLeadsPage />} />
        <Route path="/leads/:designation/:username/leads-distribution" element={<LeadDistributionPage />} />
        <Route path="/leads/:designation/:username/lead/:id" element={<LeadDetailsPage />} />
        <Route path="/lead/:id" element={<NavigateToLead />} />
        <Route path="/leads/lead/:id" element={<LeadDetailsPage />} />
        <Route path="/deals/deal/:id" element={<LeadDetailsPage />} />
        <Route path="/task/:taskId" element={<TaskDetailsPage />} />
        <Route path="/pipeline" element={<CrmPipelinePage />} />
        <Route path="/campaign" element={<CrmCampaignPage />} />
        <Route path="/projects/:designation/:username/list" element={<CrmProjectsPage />} />
        <Route path="/estimations" element={<EstimationsPage />} />
        <Route path="/sales/:designation/:username/estimations" element={<EstimationsPage />} />
        <Route path="/chat" element={<ITChatPage />} />
        <Route path="/video-call" element={<VideoCallPage />} />
        <Route path="/video-call/:code" element={<VideoCallPage />} />
        <Route path="/audio-call" element={<AudioCallPage />} />
        <Route path="/call-history" element={<CallHistoryPage />} />


        {/* Catch-all route mapping unhandled routes based on URL structure */}
        
        {/* Dynamic calendar routes based on department */}
        <Route path="/deals/:designation/:username/calendar" element={<CalendarPage />} />
        <Route path="/hr/:designation/:username/calendar" element={<CalendarPage />} />
        <Route path="/leads/:designation/:username/calendar" element={<CalendarPage />} />
        <Route path="/projects/:designation/:username/calendar" element={<CalendarPage />} />
        <Route path="/sales/:designation/:username/calendar" element={<CalendarPage />} />
        <Route path="/calendar" element={<CalendarPage />} />
        
        <Route path="/projects/:designation/:username/seo-gmb" element={<SeoGmbPage />} />
        
        {/* Marketing Routes */}
        <Route path="/marketing/seo-gmb/:username/dashboard" element={<SeoGmbPage />} />
        <Route path="/marketing/:designation/:username/dashboard" element={<MarketingDashboard />} />
        <Route path="/marketing/:designation/:username/kanban" element={<MarketingKanbanPage />} />
        <Route path="/marketing/:designation/:username/backlog" element={<BacklogPage department="Marketing" />} />
        <Route path="/marketing/:designation/:username/list" element={<CrmProjectsPage department="Marketing" />} />
        <Route path="/marketing/:designation/:username/projects" element={<CrmProjectsPage department="Marketing" />} />
        <Route path="/marketing/:designation/:username/tasks" element={<TasksPage department="Marketing" />} />
        <Route path="/marketing/:designation/:username/seo-gmb" element={<SeoGmbPage />} />
        <Route path="/marketing/:designation/:username/campaign" element={<CrmCampaignPage department="Marketing" />} />
        <Route path="/marketing/:designation/:username/calendar" element={<CalendarPage department="Marketing" />} />
        <Route path="/marketing/:designation/:username/all-blogs" element={<AllBlogsPage />} />
        <Route path="/marketing/:designation/:username/file-manager" element={<FileManagerPage department="Marketing" />} />
        <Route path="/marketing/:designation/:username/analytics" element={<AnalyticsPage department="Marketing" />} />
        <Route path="/marketing/:designation/:username/reports" element={<WorkloadReportPage department="Marketing" />} />
        <Route path="/marketing/:designation/:username/activities" element={<ActivitiesPage department="Marketing" />} />
        <Route path="/marketing/:designation/:username/teams" element={<ITTeamsPage department="Marketing" />} />

        {/* SEO & GMB Department Routes */}
        <Route path="/seo-gmb/:designation/:username/dashboard" element={<SeoGmbPage mode="seo" tab="dashboard" />} />
        <Route path="/seo-gmb/:designation/:username/projects" element={<SeoGmbProjectsPage />} />
        <Route path="/seo-gmb/:designation/:username/project-setup" element={<SeoGmbProjectSetupPage />} />
        <Route path="/seo-gmb/:designation/:username/website-audit" element={<SeoGmbWebsiteAuditPage />} />
        <Route path="/seo-gmb/:designation/:username/keyword-management" element={<SeoGmbKeywordManagementPage />} />
        <Route path="/seo-gmb/:designation/:username/on-page-seo" element={<SeoGmbOnPageSeoPage />} />
        <Route path="/seo-gmb/:designation/:username/content-marketing" element={<SeoGmbContentMarketingPage />} />
        <Route path="/seo-gmb/:designation/:username/off-page-seo" element={<SeoGmbOffPageSeoPage />} />
        <Route path="/seo-gmb/:designation/:username/gmb-profile" element={<SeoGmbGmbProfilePage />} />
        <Route path="/seo-gmb/:designation/:username/google-posts" element={<SeoGmbPage mode="gmb" tab="google-posts" />} />
        <Route path="/seo-gmb/:designation/:username/customer-engagement" element={<SeoGmbPage mode="gmb" tab="customer-engagement" />} />
        <Route path="/seo-gmb/:designation/:username/media-management" element={<SeoGmbPage mode="gmb" tab="media-management" />} />
        <Route path="/seo-gmb/:designation/:username/local-seo" element={<SeoGmbPage mode="gmb" tab="local-seo" />} />
        <Route path="/seo-gmb/:designation/:username/google-integrations" element={<SeoGmbGoogleIntegrationsPage />} />
        <Route path="/seo-gmb/:designation/:username/rank-tracking" element={<SeoGmbRankTrackingPage />} />
        <Route path="/seo-gmb/:designation/:username/tasks" element={<TasksPage department="SEO" />} />
        <Route path="/seo-gmb/:designation/:username/calendar" element={<CalendarPage department="SEO" />} />
        <Route path="/seo-gmb/:designation/:username/reports" element={<SeoGmbReportsPage />} />
        <Route path="/seo-gmb/:designation/:username/documents" element={<SeoGmbDocumentsPage />} />
        <Route path="/seo-gmb/:designation/:username/automation" element={<SeoGmbAutomationPage />} />
        <Route path="/seo-gmb/:designation/:username/profile-settings" element={<ProfileSettingsPage />} />
        <Route path="/seo-gmb/:designation/:username/geo-optimization" element={<SeoGmbGeoOptimizationPage />} />
        <Route path="/seo-gmb/:designation/:username/ai-content-generation" element={<SeoGmbAiContentGenerationPage />} />
        <Route path="/seo-gmb/:designation/:username/predictive-analysis" element={<SeoGmbPredictiveAnalysisPage />} />
        <Route path="/seo-gmb/:designation/:username/location-intelligence" element={<SeoGmbLocationIntelligencePage />} />
        
        {/* IT Routes */}
        <Route path="/it/:designation/:username/dashboard" element={<ITDashboardForRole />} />
        <Route path="/it/:designation/:username/repositories" element={<ITRepositoriesPage />} />
        <Route path="/it/:designation/:username/projects" element={<CrmProjectsPage department="IT" />} />
        <Route path="/it/:designation/:username/tasks" element={<ITTasksPage />} />
        <Route path="/it/:designation/:username/kanban" element={<ITKanbanPage />} />
        <Route path="/it/:designation/:username/backlog" element={<BacklogPage department="IT" />} />
        <Route path="/it/:designation/:username/bugs" element={<ITBugTrackingPage />} />
        <Route path="/it/:designation/:username/bugs/:subpage" element={<ITBugTrackingPage />} />
        <Route path="/it/:designation/:username/test-cases" element={<ITTestCasesPage />} />
        <Route path="/it/:designation/:username/analytics" element={<ITAnalyticsPage />} />
        <Route path="/it/:designation/:username/reports" element={<WorkloadReportPage department="IT" />} />
        <Route path="/it/:designation/:username/activities" element={<ITActivitiesPage />} />
        <Route path="/it/:designation/:username/documents" element={<SeoGmbDocumentsPage />} />
        <Route path="/it/:designation/:username/documents/upload" element={<ITUploadDocumentPage />} />
        <Route path="/it/:designation/:username/calendar" element={<ITCalendarPage />} />
        <Route path="/it/:designation/:username/chat" element={<ITChatPage />} />
        <Route path="/marketing/:designation/:username/chat" element={<ITChatPage />} />
        <Route path="/hr/:designation/:username/chat" element={<ITChatPage />} />
        <Route path="/seo-gmb/:designation/:username/chat" element={<ITChatPage />} />
        <Route path="/deals/:designation/:username/chat" element={<ITChatPage />} />
        <Route path="/leads/:designation/:username/chat" element={<ITChatPage />} />
        <Route path="/projects/:designation/:username/chat" element={<ITChatPage />} />
        <Route path="/it/:designation/:username/notes" element={<ITNotesPage />} />
        <Route path="/sales/:designation/:username/notes" element={<ITNotesPage />} />
        <Route path="/marketing/:designation/:username/notes" element={<ITNotesPage />} />
        <Route path="/seo-gmb/:designation/:username/notes" element={<ITNotesPage />} />
        <Route path="/hr/:designation/:username/notes" element={<ITNotesPage />} />
        <Route path="/deals/:designation/:username/notes" element={<ITNotesPage />} />
        <Route path="/leads/:designation/:username/notes" element={<ITNotesPage />} />
        <Route path="/projects/:designation/:username/notes" element={<ITNotesPage />} />
        <Route path="/super-admin/notes" element={<ITNotesPage />} />
        <Route path="/:dept/:designation/:username/notes" element={<ITNotesPage />} />
        <Route path="/:dept/:designation/:username/notes/create" element={<CreateNotePage />} />
        <Route path="/it/:designation/:username/teams" element={<ITTeamsPage />} />
        <Route path="/it/:designation/:username/manager-dashboard" element={<ITManagerDashboard />} />
        <Route path="/it/:designation/:username/ticket-assignments" element={<ITTicketAssignmentsPage />} />
        
        {/* HR Routes */}
        <Route path="/hr/:designation/:username/dashboard" element={<HRDashboard />} />
        <Route path="/hr/:designation/:username/employees" element={<HREmployees />} />
        <Route path="/hr/:designation/:username/attendance" element={<HRAttendance />} />
        <Route path="/hr/:designation/:username/recruitment" element={<HRRecruitment />} />
        <Route path="/hr/:designation/:username/performance" element={<HRPerformance />} />
        <Route path="/hr/:designation/:username/payroll" element={<HRPayroll />} />
        <Route path="/hr/:designation/:username/registration-requests" element={<RegistrationRequestsPage />} />
        <Route path="/hr/registration-requests" element={<RegistrationRequestsPage />} />
        <Route path="/hr/:designation/:username/activities" element={<ITActivitiesPage />} />
        <Route path="/hr/:designation/:username/tasks" element={<TasksPage department="HR" />} />
        
        {/* Dynamic tasks routes based on department */}
        <Route path="/deals/:designation/:username/tasks" element={<TasksPage />} />
        <Route path="/leads/:designation/:username/tasks" element={<TasksPage />} />
        <Route path="/projects/:designation/:username/tasks" element={<TasksPage />} />
        <Route path="/sales/:designation/:username/kanban" element={<ITKanbanPage department="Sales" />} />
        <Route path="/sales/:designation/:username/tasks" element={<SalesTasksRedirect />} />
        <Route path="/tasks" element={<TasksPage />} />

        {/* Meetings: schedule, track and MOM */}
        <Route path="/meetings" element={<MeetingsPage />} />
        <Route path="/sales/:designation/:username/meetings" element={<MeetingsPage />} />
        <Route path="/marketing/:designation/:username/meetings" element={<MeetingsPage />} />
        <Route path="/it/:designation/:username/meetings" element={<MeetingsPage />} />
        <Route path="/hr/:designation/:username/meetings" element={<MeetingsPage />} />
        <Route path="/deals/:designation/:username/meetings" element={<MeetingsPage />} />
        <Route path="/projects/:designation/:username/meetings" element={<MeetingsPage />} />

        {/* Dynamic followups routes based on department */}
        <Route path="/deals/:designation/:username/followups" element={<FollowupsPage />} />
        <Route path="/leads/:designation/:username/followups" element={<FollowupsPage />} />
        <Route path="/projects/:designation/:username/followups" element={<FollowupsPage />} />
        <Route path="/sales/:designation/:username/followups" element={<FollowupsPage />} />
        <Route path="/followups" element={<FollowupsPage />} />
        
        {/* Dynamic analytics/reports routes based on department */}
        <Route path="/leads/:designation/:username/analytics" element={<AnalyticsPage />} />
        <Route path="/projects/:designation/:username/analytics" element={<AnalyticsPage />} />
        <Route path="/sales/:designation/:username/analytics" element={<AnalyticsPage />} />
        <Route path="/deals/:designation/:username/reports" element={<AnalyticsPage />} />
        <Route path="/leads/:designation/:username/reports" element={<AnalyticsPage />} />
        <Route path="/projects/:designation/:username/reports" element={<AnalyticsPage />} />
        <Route path="/sales/:designation/:username/reports" element={<SalesDeskReportsPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        
        {/* Dynamic routes for shared modules across departments */}
        {DEPARTMENTS.map(dept => (
          <React.Fragment key={dept}>
            <Route path={`/${dept}/:designation/:username/*`} element={<DepartmentRoute>
              <Suspense fallback={<PageLoading />}><Routes>
                <Route path="contacts" element={<ContactsPage />} />
                <Route path="companies" element={<CrmCompaniesPage />} />
                <Route path="campaign" element={<CrmCampaignPage />} />
                <Route path="proposals" element={<ProposalsPage />} />
                <Route path="contracts" element={<ContractsPage />} />
                <Route path="estimations" element={<EstimationsPage />} />
                <Route path="invoices" element={<InvoicesPage />} />
                <Route path="payments" element={<PaymentsPage />} />
                <Route path="activities" element={<ActivitiesPage />} />
                <Route path="chat" element={<ITChatPage />} />
                <Route path="video-call" element={<VideoCallPage />} />
                <Route path="audio-call" element={<AudioCallPage />} />
                <Route path="call-history" element={<CallHistoryPage />} />
                <Route path="email" element={<EmailPage />} />
                <Route path="todo" element={<TodoPage />} />
                <Route path="notes" element={<NotesPage />} />
                <Route path="file-manager" element={<FileManagerPage />} />
                <Route path="social-feed" element={<SocialFeedPage />} />
                <Route path="kanban" element={<KanbanPage />} />
                <Route path="list" element={
                  dept === 'leads' ? <CrmLeadsPage /> :
                  dept === 'projects' ? <CrmProjectsPage /> :
                  <CrmDealsPage />
                } />
                <Route path="details/:id" element={<ProjectDetailsPage />} />
                <Route path="customers" element={<CustomersPage />} />
                <Route path="quotations" element={<QuotationsPage />} />
                <Route path="targets" element={<SalesTargetsPage />} />
                <Route path="performance" element={<PerformancePage />} />
                <Route path="commission" element={<CommissionPage />} />
                <Route path="distribution" element={<LeadDistributionPage />} />
              </Routes></Suspense>
            </DepartmentRoute>} />
          </React.Fragment>
        ))}
        
        <Route path="/email" element={<EmailPage />} />
        <Route path="/todo" element={<TodoPage />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/proposals" element={<ProposalsPage />} />
        <Route path="/contracts" element={<ContractsPage />} />
        <Route path="/notes" element={<NotesPage />} />
        <Route path="/file-manager" element={<FileManagerPage />} />
        <Route path="/social-feed" element={<SocialFeedPage />} />
        <Route path="/kanban" element={<KanbanPage />} />
        <Route path="/invoices" element={<InvoicesPage />} />
        <Route path="/payments" element={<PaymentsPage />} />
        <Route path="/payment/:invoiceId" element={<PaymentDetailsPage />} />
        <Route path="/activities" element={<ActivitiesPage />} />
        <Route path="/followups" element={<FollowupsPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/lead-report" element={<LeadReport />} />
        <Route path="/deal-report" element={<DealReport />} />
        <Route path="/contact-report" element={<ContactReportsPage />} />
        <Route path="/company-report" element={<CompanyReportsPage />} />
        <Route path="/project-report" element={<ProjectReportsPage />} />
        <Route path="/task-report" element={<TaskReportsPage />} />
        <Route path="/manage-users" element={<ManageUsersPage />} />
        <Route path="/roles-permissions" element={<RolesPermissionsPage />} />
        <Route path="/role-permissions-detail" element={<RolePermissionsDetailPage />} />
        <Route path="/delete-request" element={<DeleteAccountRequestPage />} />
        <Route path="/membership" element={<MembershipPlansPage />} />
        <Route path="/membership-plans" element={<MembershipPlansPage />} />
        <Route path="/membership-addons" element={<MembershipAddonsPage />} />
        <Route path="/membership-transactions" element={<MembershipTransactionsPage />} />
        <Route path="/pages" element={<PagesPage />} />
        <Route path="/all-blogs" element={<AllBlogsPage />} />
        <Route path="/blog-categories" element={<BlogCategoriesPage />} />
        <Route path="/blog-comments" element={<BlogCommentsPage />} />
        <Route path="/blog-tags" element={<BlogTagsPage />} />
        <Route path="/blog" element={<AllBlogsPage />} />
        <Route path="/location" element={<div className="p-2 bg-[#F7F8F9] min-h-screen"><div className="bg-white rounded p-3 "><h1 className="text-2xl  mb-4">Location</h1><p className="text-gray-600">Location page coming soon...</p></div></div>} />
        <Route path="/testimonials" element={<div className="p-2 bg-[#F7F8F9] min-h-screen"><div className="bg-white rounded p-3 "><h1 className="text-2xl  mb-4">Testimonials</h1><p className="text-gray-600">Testimonials page coming soon...</p></div></div>} />
        <Route path="/faq" element={<div className="p-2 bg-[#F7F8F9] min-h-screen"><div className="bg-white rounded p-3 "><h1 className="text-2xl  mb-4">FAQ</h1><p className="text-gray-600">FAQ page coming soon...</p></div></div>} />
        
        {/* Super Admin routes with new paths */}
        <Route path="/super-admin" element={<ProtectedRoute requiredRoles="Super Admin"><SuperAdminDashboard /></ProtectedRoute>} />
        <Route path="/super-admin/companies" element={<ProtectedRoute requiredRoles="Super Admin"><Companies /></ProtectedRoute>} />
        <Route path="/super-admin/subscriptions" element={<ProtectedRoute requiredRoles="Super Admin"><Subscriptions /></ProtectedRoute>} />
        <Route path="/super-admin/packages" element={<ProtectedRoute requiredRoles="Super Admin"><Packages /></ProtectedRoute>} />
        <Route path="/super-admin/domain" element={<ProtectedRoute requiredRoles="Super Admin"><Domain /></ProtectedRoute>} />
        <Route path="/super-admin/purchase-transaction" element={<ProtectedRoute requiredRoles="Super Admin"><PurchaseTransaction /></ProtectedRoute>} />
        <Route path="/super-admin/registration-requests" element={<ProtectedRoute requiredRoles={['Super Admin', 'Admin']}><RegistrationRequestsPage /></ProtectedRoute>} />
        <Route path="/registration-requests" element={<RegistrationRequestsPage />} />
      </Routes></Suspense>
    </Layout>
    </>
  );
}

function App() {
  return (
    <Router>
      <AuthProvider>
        <Suspense fallback={<PageLoading />}><Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/landing" element={<LandingPage />} />
          <Route path="/privacy" element={<PrivacyPolicyPage />} />
          <Route path="/open-task/:key" element={<OpenTaskRedirect />} />
          <Route path="/it/tasks" element={<OpenTaskRedirect />} />
          <Route path="/marketing/tasks" element={<OpenTaskRedirect />} />
          <Route path="/sso-login" element={<SSOLogin />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route
            path="/*"
            element={
              <ProtectedRoute>
                <AppContent />
              </ProtectedRoute>
            }
          />
        </Routes></Suspense>
      </AuthProvider>
    </Router>
  );
}

export default App;
