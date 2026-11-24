import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useSession } from "./lib/session";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Landing from "./pages/Landing";
import Calendar from "./pages/Calendar";
import RideForm from "./pages/RideForm";
import Customers from "./pages/Customers";
import CustomerCard from "./pages/CustomerCard";
import Admin from "./pages/Admin";
import Import from "./pages/Import";
import ShareTarget from "./pages/ShareTarget";
import Exchange from "./pages/Exchange";
import Stories from "./pages/Stories";
import More from "./pages/More";
import TakeRide from "./pages/TakeRide";
import Drivers from "./pages/Drivers";
import MonthEnd from "./pages/MonthEnd";
import Prices from "./pages/Prices";
import Recurring from "./pages/Recurring";
import Settings from "./pages/Settings";
import DriverResponse from "./pages/DriverResponse";
import VacationsPage from "./pages/VacationsPage";
import DriverLayout from "./components/DriverLayout";
import AccountClosed from "./components/AccountClosed";
import AnnouncementPopup from "./components/AnnouncementPopup";
import MyRides from "./pages/driver/MyRides";
import MyPay from "./pages/driver/MyPay";
import MyVacations from "./pages/driver/MyVacations";

export default function App() {
  const { session, loading, org, signOut, isAdmin } = useSession();
  const location = useLocation();

  // Public pages for drivers (no login): /d/<token> (my ride), /take/<token> (free ride, first takes it)
  if (location.pathname.startsWith("/d/") || location.pathname.startsWith("/take/")) {
    return (
      <Routes>
        <Route path="/d/:token" element={<DriverResponse />} />
        <Route path="/take/:token" element={<TakeRide />} />
      </Routes>
    );
  }

  if (loading) return <div className="center muted">טוען…</div>;
  // Visitors: the sales page at "/", the login at /login (and anywhere else)
  if (!session) return location.pathname === "/" ? <Landing /> : <Login />;
  if (!org) {
    return (
      <div className="center">
        <p>המשתמש עדיין לא משויך לעסק. פנו למנהל המערכת.</p>
        <button className="btn" onClick={signOut}>יציאה</button>
      </div>
    );
  }

  // Trial ended or business paused: the database hides the data, explain instead of showing empty screens
  if (!org.is_open && !isAdmin) return <><AccountClosed /><AnnouncementPopup /></>;

  // Drivers get their own small app: only their rides, payments and vacations
  if (org.role === "driver") {
    return (
      <>
      <AnnouncementPopup />
      <Routes>
        <Route element={<DriverLayout />}>
          <Route path="/" element={<MyRides />} />
          <Route path="/pay" element={<MyPay />} />
          <Route path="/vacations" element={<MyVacations />} />
          <Route path="/stories" element={<Stories />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/more" element={<More />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      </>
    );
  }

  return (
    <>
    <AnnouncementPopup />
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Calendar />} />
        <Route path="/rides/new" element={<RideForm />} />
        <Route path="/rides/:id" element={<RideForm />} />
        <Route path="/customers" element={<Customers />} />
        <Route path="/customers/:id" element={<CustomerCard />} />
        <Route path="/drivers" element={<Drivers />} />
        <Route path="/vacations" element={<VacationsPage />} />
        <Route path="/prices" element={<Prices />} />
        <Route path="/recurring" element={<Recurring />} />
        <Route path="/month" element={<MonthEnd />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/more" element={<More />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/import" element={<Import />} />
        <Route path="/share" element={<ShareTarget />} />
        <Route path="/exchange" element={<Exchange />} />
        <Route path="/stories" element={<Stories />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
    </>
  );
}
