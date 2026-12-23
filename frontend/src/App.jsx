import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import LoginPage from './pages/LoginPage';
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
import UnauthorizedPage from './pages/UnauthorizedPage';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <DashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/users"
            element={
              <ProtectedRoute allowedRoles={['SUPER_ADMIN']} requiredPermission="users:view">
                <UsersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/pos"
            element={
              <ProtectedRoute>
                <PosPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/catering"
            element={
              <ProtectedRoute requiredPermission="catering:view">
                <CateringPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/accounting"
            element={
              <ProtectedRoute requiredPermission="accounting:view">
                <AccountingPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/inventory"
            element={
              <ProtectedRoute requiredPermission="inventory:view">
                <InventoryPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/production"
            element={
              <ProtectedRoute requiredPermission="production:view">
                <ProductionPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/barcodes"
            element={
              <ProtectedRoute requiredPermission="barcodes:view">
                <BarcodesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/transfers"
            element={
              <ProtectedRoute requiredPermission="transfers:view">
                <TransfersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/gst-reports"
            element={
              <ProtectedRoute requiredPermission="gst:view">
                <GstReportsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/unauthorized"
            element={
              <ProtectedRoute>
                <UnauthorizedPage />
              </ProtectedRoute>
            }
          />
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
