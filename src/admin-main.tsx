import { createRoot } from 'react-dom/client';
import AdminApp from './apps/AdminApp.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <AdminApp />
  </ErrorBoundary>
);
