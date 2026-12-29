import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import LoginPage from './pages/LoginPage';
import UnauthorizedPage from './pages/UnauthorizedPage';

// Simple Mode (Default — 6 clean, easy screens)
import SimpleHomePage from './pages/simple/SimpleHomePage';
import SimpleStockPage from './pages/simple/SimpleStockPage';
import SimpleBarcodesPage from './pages/simple/SimpleBarcodesPage';
import SimplePosPage from './pages/simple/SimplePosPage';
import SimpleCateringPage from './pages/simple/SimpleCateringPage';
import SimpleStaffPage from './pages/simple/SimpleStaffPage';

// Full Enterprise Mode (Hidden from sidebar — safely kept under /advanced/* for Phase 2)
import DashboardPage from './pages/DashboardPage';
import UsersPage from './pages/UsersPage';
import PosPage from './pages/PosPage';
import CateringPage from './pages/CateringPage';
import AccountingPage from './pages/AccountingPage';
import InventoryPage from './pages/InventoryPage';
import ProductionPage from './pages/ProductionPage';
import BarcodesPage from './pages/BarcodesPage';
import TransfersPage from './pages/TransfersPage';
import GstReportsPage from './pages/GstReportsPage';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />

          {/* Simple Mode (Primary Client Experience) */}
          <Route path="/dashboard" element={<ProtectedRoute><SimpleHomePage /></ProtectedRoute>} />
          <Route path="/stock" element={<ProtectedRoute><SimpleStockPage /></ProtectedRoute>} />
          <Route path="/barcodes" element={<ProtectedRoute><SimpleBarcodesPage /></ProtectedRoute>} />
          <Route path="/pos" element={<ProtectedRoute><SimplePosPage /></ProtectedRoute>} />
          <Route path="/catering" element={<ProtectedRoute><SimpleCateringPage /></ProtectedRoute>} />
          <Route path="/staff" element={<ProtectedRoute><SimpleStaffPage /></ProtectedRoute>} />

          {/* Redirect old module bookmarks seamlessly to Simple Mode */}
          <Route path="/inventory" element={<Navigate to="/stock" replace />} />
          <Route path="/production" element={<Navigate to="/stock" replace />} />
          <Route path="/transfers" element={<Navigate to="/stock" replace />} />
          <Route path="/users" element={<Navigate to="/staff" replace />} />
          <Route path="/accounting" element={<Navigate to="/dashboard" replace />} />
          <Route path="/gst-reports" element={<Navigate to="/dashboard" replace />} />

          {/* Hidden Full Enterprise Mode (zero code deleted — Phase 2 ready) */}
          <Route path="/advanced/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
          <Route path="/advanced/users" element={<ProtectedRoute allowedRoles={['SUPER_ADMIN']} requiredPermission="users:view"><UsersPage /></ProtectedRoute>} />
          <Route path="/advanced/pos" element={<ProtectedRoute><PosPage /></ProtectedRoute>} />
          <Route path="/advanced/catering" element={<ProtectedRoute requiredPermission="catering:view"><CateringPage /></ProtectedRoute>} />
          <Route path="/advanced/accounting" element={<ProtectedRoute requiredPermission="accounting:view"><AccountingPage /></ProtectedRoute>} />
          <Route path="/advanced/inventory" element={<ProtectedRoute requiredPermission="inventory:view"><InventoryPage /></ProtectedRoute>} />
          <Route path="/advanced/production" element={<ProtectedRoute requiredPermission="production:view"><ProductionPage /></ProtectedRoute>} />
          <Route path="/advanced/barcodes" element={<ProtectedRoute requiredPermission="barcodes:view"><BarcodesPage /></ProtectedRoute>} />
          <Route path="/advanced/transfers" element={<ProtectedRoute requiredPermission="transfers:view"><TransfersPage /></ProtectedRoute>} />
          <Route path="/advanced/gst-reports" element={<ProtectedRoute requiredPermission="gst:view"><GstReportsPage /></ProtectedRoute>} />

          <Route path="/unauthorized" element={<ProtectedRoute><UnauthorizedPage /></ProtectedRoute>} />
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
