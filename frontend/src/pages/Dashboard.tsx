import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LogOut, Settings, Scissors, Users, SlidersHorizontal } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/calendar";
import { useAuth } from "@/lib/auth";
import { useTranslation } from "@/lib/i18n";

export function Dashboard() {
  const { user, signOut } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await signOut();
    navigate("/login", { replace: true });
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="relative z-40 border-b border-border/40 bg-card/60 backdrop-blur-xl supports-[backdrop-filter]:bg-card/50">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between px-4 py-3 md:px-6 md:py-4">
          <div className="flex items-center gap-2.5 md:gap-3">
            <img
              src="/icons/logo 36x36.svg"
              alt={`${t("landing.title")} logo`}
              width={36}
              height={36}
              className="rounded-lg shadow-sm shrink-0 md:hidden"
            />
            <img
              src="/icons/logo 42x42.svg"
              alt={`${t("landing.title")} logo`}
              width={42}
              height={42}
              className="hidden md:block rounded-xl shadow-sm shrink-0"
            />
            <div>
              <p className="hidden md:block text-xs uppercase tracking-[0.3em] text-muted-foreground">
                {t("landing.tagline")}
              </p>
              <p className="text-base md:text-lg font-semibold text-foreground leading-tight">{t("landing.title")}</p>
            </div>
          </div>
          <div className="flex items-center gap-1 md:gap-2">
            <div className="hidden text-sm text-muted-foreground md:block mr-2">
              {user?.name ?? "Owner"}
            </div>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("common.settings")}
                  className="h-9 w-9 data-[state=open]:bg-muted"
                >
                  <Settings className="h-[18px] w-[18px]" />
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                aria-label={t("common.settings")}
                className="w-52 rounded-2xl p-1.5 shadow-lg"
              >
                {[
                  { to: "/app/services", Icon: Scissors, label: t("services.title") },
                  { to: "/app/clients", Icon: Users, label: t("clients.title") },
                  { to: "/app/settings", Icon: SlidersHorizontal, label: t("common.settings") },
                ].map(({ to, Icon, label }) => (
                  <Link
                    key={to}
                    to={to}
                    className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm hover:bg-muted focus-visible:bg-muted"
                  >
                    <Icon className="h-4 w-4 text-muted-foreground" />
                    {label}
                  </Link>
                ))}
              </PopoverContent>
            </Popover>
            <Button variant="ghost" size="icon" aria-label={t("auth.signOut")} onClick={handleSignOut} className="h-9 w-9">
              <LogOut className="h-[18px] w-[18px]" />
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl px-4 pt-3 pb-24 md:px-6 md:pt-6 md:pb-6">
        <Calendar />
      </main>
    </div>
  );
}
