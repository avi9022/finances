import { NavLink } from 'react-router';
import { ThemeToggle } from './ThemeToggle.js';
import { useTheme } from '../hooks/useTheme.js';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `block rounded-md px-3 py-2 text-sm font-medium transition ${
    isActive
      ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
      : 'text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-900'
  }`;

export function Sidebar() {
  const { theme, toggle } = useTheme();
  return (
    <aside className="flex w-48 flex-col border-r border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-950">
      <div className="mb-4 px-2 text-lg font-semibold">Finances</div>
      <nav className="flex flex-1 flex-col gap-1">
        <NavLink to="/" end className={linkClass}>Balances</NavLink>
        <NavLink to="/runs" className={linkClass}>Runs</NavLink>
        <NavLink to="/logs" className={linkClass}>Logs</NavLink>
      </nav>
      <div className="mt-auto flex items-center justify-between border-t border-neutral-200 pt-3 dark:border-neutral-800">
        <span className="text-xs text-neutral-500">Theme</span>
        <ThemeToggle theme={theme} onToggle={toggle} />
      </div>
    </aside>
  );
}
