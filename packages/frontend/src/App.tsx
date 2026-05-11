import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout.js';
import { BalancesPage } from './pages/BalancesPage.js';
import { LogsPage } from './pages/LogsPage.js';
import { ProviderDetailPage } from './pages/ProviderDetailPage.js';
import { RunDetailPage } from './pages/RunDetailPage.js';
import { RunsListPage } from './pages/RunsListPage.js';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<BalancesPage />} />
          <Route path="providers/:source" element={<ProviderDetailPage />} />
          <Route path="runs" element={<RunsListPage />} />
          <Route path="runs/:id" element={<RunDetailPage />} />
          <Route path="logs" element={<LogsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
