// "עוד": everything that is not on the bottom menu, plus day / night look.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useCanEdit, useSession } from "../lib/session";
import { getTheme, setTheme, type Theme } from "../lib/theme";
import Icon, { type IconName } from "../components/Icon";

type Item = { to: string; icon: IconName; label: string };

export default function More() {
  const { org, isAdmin } = useSession();
  const canEdit = useCanEdit();
  const [theme, setT] = useState<Theme>(getTheme());
  const driver = org?.role === "driver";

  const items: Item[] = driver
    ? [
        { to: "/vacations", icon: "palm", label: "החופשות שלי" },
        { to: "/settings", icon: "settings", label: "הגדרות" },
      ]
    : [
        { to: "/prices", icon: "tag", label: "מחירון" },
        { to: "/month", icon: "chart", label: "סוף חודש" },
        { to: "/stories", icon: "mic", label: "נהגים משתפים" },
        { to: "/recurring", icon: "repeat", label: "נסיעות קבועות" },
        { to: "/vacations", icon: "palm", label: "חופשות נהגים" },
        ...(canEdit ? [{ to: "/import", icon: "upload" as IconName, label: "ייבוא מאקסל" }] : []),
        { to: "/settings", icon: "settings", label: "הגדרות" },
        ...(isAdmin ? [{ to: "/admin", icon: "shield" as IconName, label: "ניהול עסקים (אדמין)" }] : []),
      ];

  const pick = (t: Theme) => { setTheme(t); setT(t); };

  return (
    <div className="stack">
      <h2>עוד</h2>
      <ul className="more-list">
        {items.map((it) => (
          <li key={it.to}>
            <Link to={it.to}>
              <span className="more-ico"><Icon name={it.icon} size={20} /></span>
              {it.label}
              <span className="more-go"><Icon name="chevron" size={18} /></span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="panel stack">
        <strong>מראה</strong>
        <div className="seg" role="group" aria-label="מראה">
          <button className={theme === "light" ? "on" : ""} onClick={() => pick("light")}>יום</button>
          <button className={theme === "dark" ? "on" : ""} onClick={() => pick("dark")}>לילה</button>
          <button className={theme === "auto" ? "on" : ""} onClick={() => pick("auto")}>לפי הטלפון</button>
        </div>
        <span className="small muted">מצב לילה נוח לעיניים בנסיעות של ערב ולילה.</span>
      </div>
    </div>
  );
}
