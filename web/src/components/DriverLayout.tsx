import { NavLink, Outlet } from "react-router-dom";
import { useDriverOrgs, useSession } from "../lib/session";
import Icon, { type IconName } from "./Icon";

function Tab({ to, icon, label, end }: { to: string; icon: IconName; label: string; end?: boolean }) {
  return (
    <NavLink to={to} end={end} aria-label={label}>
      <span className="tab-icon"><Icon name={icon} size={22} /></span>
      <span>{label}</span>
    </NavLink>
  );
}

export default function DriverLayout() {
  const { org } = useSession();
  const driverOrgs = useDriverOrgs();
  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">נסיעות · נהג</span>
        <span className="muted small">{driverOrgs.length > 1 ? `${driverOrgs.length} עסקים` : org?.name}</span>
      </header>
      <main className="content">
        <Outlet />
      </main>
      <nav className="tabbar tabbar-4" aria-label="תפריט נהג">
        <Tab to="/" end icon="car" label="הנסיעות שלי" />
        <Tab to="/pay" icon="wallet" label="תשלומים" />
        <Tab to="/stories" icon="mic" label="משתפים" />
        <Tab to="/more" icon="menu" label="עוד" />
      </nav>
    </div>
  );
}
