import { Route, Switch } from "wouter";
import { Toaster } from "sonner";
import { ThemeProvider } from "next-themes";
import AppLayout from "@/components/AppLayout";
import Home from "@/pages/Home";
import Login from "@/pages/Login";
import Dashboard from "@/pages/Dashboard";
import MapView from "@/pages/MapView";
import RelativeMarket from "@/pages/RelativeMarket";
import Medications from "@/pages/Medications";
import Alerts from "@/pages/Alerts";
import Pricing from "@/pages/Pricing";
import HighDemand from "@/pages/HighDemand";
import Settings from "@/pages/Settings";
import Admin from "@/pages/Admin";
import NotFound from "@/pages/NotFound";

export default function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="light">
      <Toaster position="top-right" richColors />
      <Switch>
        <Route path="/login" component={Login} />
        <Route>
          <AppLayout>
            <Switch>
              <Route path="/" component={Home} />
              <Route path="/dashboard" component={Dashboard} />
              <Route path="/map" component={MapView} />
              <Route path="/mercado-relativo" component={RelativeMarket} />
              <Route path="/medications" component={Medications} />
              <Route path="/alerts" component={Alerts} />
              <Route path="/precos" component={Pricing} />
              <Route path="/alta-demanda" component={HighDemand} />
              <Route path="/settings" component={Settings} />
              <Route path="/admin" component={Admin} />
              <Route component={NotFound} />
            </Switch>
          </AppLayout>
        </Route>
      </Switch>
    </ThemeProvider>
  );
}
