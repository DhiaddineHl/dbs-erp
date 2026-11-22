"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { NAV_STRUCTURE, entreeAutorisee } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { useNonLus } from "@/components/messagerie/etat";
import { useVuesRh } from "@/components/layout/rh-vues";

const STAGE_COLOR: Record<number, string> = {
  1: "var(--s1)",
  2: "var(--s2)",
  3: "var(--s3)",
  4: "var(--s4)",
  5: "var(--s5)",
};

export function Sidebar({
  modules,
  badges = {},
  onNaviguer,
}: {
  modules: Record<string, boolean>;
  /** Pastilles calculées sur les données (lib/services/compteurs-menu.ts). */
  badges?: Record<string, number>;
  /** Sur téléphone, le menu est un panneau : choisir une page le referme. */
  onNaviguer?: () => void;
}) {
  const pathname = usePathname();
  const vueCourante = useSearchParams().get("v") ?? "dashboard";
  const vuesRh = useVuesRh();
  // Messagerie : pastille en direct (relevée par la veille), pas au chargement de page.
  const nonLus = useNonLus();
  const pastille = (id: string) => (id === "messagerie" ? nonLus : (badges[id] ?? 0));

  // Filter nav by the authenticated role's module permissions (loaded from DB
  // in the (app) layout). Admin receives an all-true map. `masque` retire le
  // lien du menu sans toucher à la route ni aux droits.
  const groups = NAV_STRUCTURE.map((g) => ({
    ...g,
    items: g.items.filter((it) => !it.masque && entreeAutorisee(it, modules)),
  })).filter((g) => g.items.length > 0);

  return (
    <aside className="flex h-full w-[248px] flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-sidebar-border bg-sidebar px-5 py-4">
        <span className="flex size-9 items-center justify-center rounded-lg bg-gradient-to-br from-brand to-purple text-white">
          <Image
            src="/icon-192.png"
            alt="Logo"
            width={50}
            height={60}
          />
        </span>
        <span className="text-base font-extrabold tracking-tight text-white">
          Pilot<span className="text-stage-1">Pro</span>
        </span>
      </div>

      <nav className="flex-1 py-1.5">
        {groups.map((group) => (
          <div key={group.label} className="py-1.5">
            <div className="flex items-center gap-2 px-5 pb-1 pt-3">
              {group.stage && (
                <span
                  className="size-3 shrink-0 rounded-[4px]"
                  style={{ background: STAGE_COLOR[group.stage] }}
                />
              )}
              <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-slate-500">
                {group.label}
              </span>
            </div>
            {group.items.map((item) => {
              const active = pathname === item.href.split("?")[0];
              const Icon = item.icon;
              const dedans = pathname === item.href || pathname.startsWith(`${item.href}/`);
              const sousLiens = dedans ? (item.sousLiens ?? []).filter((s) => !vuesRh || vuesRh.includes(s.v)) : [];
              return (
                <div key={item.id}>
                <Link
                  href={item.href}
                  aria-expanded={item.sousLiens ? dedans : undefined}
                  onClick={onNaviguer}
                  className={cn(
                    "flex items-center gap-3 border-l-[2.5px] border-transparent px-5 py-3 text-[13.5px] text-slate-400 transition-colors hover:bg-sidebar-accent hover:text-slate-200 lg:py-2 lg:text-[12.5px]",
                    active &&
                      "border-l-brand bg-gradient-to-r from-brand/20 to-transparent font-semibold text-white",
                  )}
                >
                  <Icon className="size-[18px] shrink-0" />
                  <span className="truncate">{item.label}</span>
                  {pastille(item.id) ? (
                    <span
                      className={cn(
                        "ml-auto min-w-[18px] rounded-full px-1.5 py-px text-center text-[9px] font-bold text-white",
                        item.id === "messagerie" ? "bg-emerald-600" : "bg-[var(--danger)]",
                      )}
                    >
                      {pastille(item.id)}
                    </span>
                  ) : null}
                </Link>
                {sousLiens.length > 0 && (
                  <div className="pb-1">
                    {sousLiens.map((s) => {
                      const actif = vueCourante === s.v;
                      return (
                        <Link
                          key={s.v}
                          href={s.href}
                          onClick={onNaviguer}
                          aria-current={actif ? "page" : undefined}
                          className={cn(
                            "ml-[29px] flex items-center border-l border-sidebar-border py-2.5 pl-4 pr-5 text-[13px] text-slate-400 transition-colors hover:bg-sidebar-accent hover:text-slate-200 lg:py-1.5 lg:text-[12px]",
                            actif && "border-l-brand font-semibold text-white",
                          )}
                        >
                          <span className="truncate">{s.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}
                </div>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
}
