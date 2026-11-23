import { NavLink, Outlet } from "react-router-dom";
import { ROLE_LABELS, useCanEdit, useSession } from "../lib/session";
import { TrialBanner } from "./AccountClosed";
import { trialDaysLeft } from "../lib/contact";
import ExchangeBanner from "./ExchangeBanner";
import { useExchangeAlerts } from "../lib/useExchangeAlerts";
import Icon, { type IconName } from "./Icon";

function Tab({ to, icon, label, badge, end }: { to: string; icon: IconName; label: string; badge?: number; end?: boolean }) {
  return (
    <NavLink to={to} end={end} aria-label={badge ? `${label}, ${badge} חדשות` : label}>
      <span className="tab-icon">
        <Icon name={icon} size={22} />
        {badge ? <span className="tab-badge">{badge > 9 ? "9+" : badge}</span> : null}
      </span>
      <span>{label}</span>
    </NavLink>
  );
}

export default function Layout() {
  const { org } = useSession();
  const canEdit = useCanEdit();
  const { fresh, waiting } = useExchangeAlerts();
  const daysLeft = org && org.role === "owner" ? trialDaysLeft(org.trial_ends, org.plan_status) : null;
  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">נסיעות</span>
        <span className="muted small">{org?.name}</span>
      </header>
      {daysLeft !== null && <TrialBanner daysLeft={daysLeft} orgName={org!.name} />}
      {org?.role === "viewer" && <div className="readonly-banner">{ROLE_LABELS.viewer}: אפשר לראות הכל, בלי לשנות</div>}
      <ExchangeBanner waiting={waiting} />
      <main className="content">
        <Outlet />
      </main>
      <nav className="tabbar" aria-label="תפריט ראשי">
        <Tab to="/" end icon="calendar" label="יומן" />
        <Tab to="/customers" icon="users" label="לקוחות" />
        <Tab to="/drivers" icon="car" label="נהגים" />
        {canEdit
          ? <Tab to="/exchange" icon="trending" label="בורסה" badge={fresh + waiting.length} />
          : <Tab to="/month" icon="chart" label="סוף חודש" />}
        <Tab to="/more" icon="menu" label="עוד" />
      </nav>
    </div>
  );
}
