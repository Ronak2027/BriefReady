import { Link } from 'react-router-dom';
import { Button } from '../components/ui';
import { useAuth } from '../context/Auth';

export default function NotFound() {
  const { user } = useAuth();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-page px-6 text-center">
      <p className="text-[96px] font-bold leading-none tracking-tight text-brand">404</p>
      <h1 className="mt-4 text-2xl font-bold">Page not found</h1>
      <p className="mt-2 max-w-sm text-sm text-muted">The page you are looking for doesn't exist or may have been moved.</p>
      <div className="mt-7 flex items-center gap-4">
        <Button as={Link} to={user ? '/dashboard' : '/'}>{user ? 'Back to Dashboard' : 'Go Home'}</Button>
        {user && <Link to="/" className="text-[13px] font-medium text-muted hover:text-ink">Go Home</Link>}
      </div>
    </div>
  );
}
