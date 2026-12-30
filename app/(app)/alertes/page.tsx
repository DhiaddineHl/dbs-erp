import { exigerModule, userRole } from "@/lib/auth/server";
import {
  AlertCircle,
  TriangleAlert,
  Bell,
  Boxes,
  Clock,
  Euro,
  Factory,
  Gauge,
  Layers,
  PackageSearch,
  PencilRuler,
  Scale,
  ShieldCheck,
  Truck,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/page-header";
import { KpiCard, KpiGrid } from "@/components/shared/kpi-card";
import { SectionPanel } from "@/components/shared/section-panel";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { getAlertes } from "@/lib/services/dashboard";
import { historiqueAnalyses } from "@/lib/services/analyse-ia";
import { listerRapports, rapportHebdoActif } from "@/lib/services/rapport-ia";
import { RapportHebdoPanel } from "./rapport-hebdo";

const ICONS: Record<string, LucideIcon> = {
  AlertCircle, TriangleAlert, Boxes, Clock, Euro, Factory, Gauge, Layers, PackageSearch, PencilRuler, Scale, ShieldCheck, Truck,
};

export default async function AlertesPage() {
  const user = await exigerModule("alertes");
  const admin = userRole(user) === "admin";
  const [{ alerts, total, critiques, avertissements }, analyses, rapports, rapportActif] = await Promise.all([
    getAlertes(),
    historiqueAnalyses().catch(() => []),
    admin ? listerRapports().catch(() => []) : Promise.resolve([]),
    admin ? rapportHebdoActif().catch(() => false) : Promise.resolve(false),
  ]);
  const derniersPoints = analyses.slice(-24).reverse();
  return (
    <>
      <PageHeader
        icon={AlertCircle}
        title="Alertes"
        description="Détection automatique : retards, matières, marges, OK PRO, qualité, rendement et équilibrage des chaînes"
      />

      <KpiGrid>
        <KpiCard label="Alertes totales" value={String(total)} icon={Bell} tone="brand" />
        <KpiCard label="Critiques" value={String(critiques)} icon={TriangleAlert} tone="danger" />
        <KpiCard label="Avertissements" value={String(avertissements)} icon={AlertCircle} tone="warning" />
      </KpiGrid>

      <SectionPanel title="Anomalies détectées" flush>
        <div className="divide-y">
          {alerts.length === 0 && (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground">
              Aucune anomalie détectée — tout est sous contrôle ✓
            </div>
          )}
          {alerts.map((a, i) => {
            const Icon = ICONS[a.iconName] ?? AlertCircle;
            return (
              <div key={i} className="flex items-center gap-3 px-4 py-3">
                <span
                  className={
                    a.tone === "danger"
                      ? "flex size-9 items-center justify-center rounded-lg bg-[var(--danger-l)] text-[var(--danger-d)]"
                      : "flex size-9 items-center justify-center rounded-lg bg-warning-muted text-warning-foreground"
                  }
                >
                  <Icon className="size-4" />
                </span>
                <div className="flex-1">
                  <div className="text-[13px] font-semibold">{a.title}</div>
                  <div className="text-[11px] text-muted-foreground">{a.detail}</div>
                </div>
                <StatusBadge tone={a.level[0]}>{a.level[1]}</StatusBadge>
                {a.href ? (
                  <Link
                    href={a.href}
                    className="inline-flex h-7 items-center rounded-md border border-input px-2.5 text-[12px] font-medium hover:bg-muted"
                  >
                    Traiter
                  </Link>
                ) : (
                  <Button variant="outline" size="sm">Traiter</Button>
                )}
              </div>
            );
          })}
        </div>
      </SectionPanel>

      {/* Rapport hebdomadaire d'amélioration : réservé à la direction (admin). */}
      {admin && (
        <SectionPanel title="🧭 Rapport d'amélioration de PilotPro (chaque semaine)" flush>
          <RapportHebdoPanel rapports={rapports.slice(-12)} actif={rapportActif} admin={admin} />
        </SectionPanel>
      )}

      {derniersPoints.length > 0 && (
        <SectionPanel title="🤖 Points d'atelier (analyse IA de chaque heure)" flush>
          <div className="divide-y">
            {derniersPoints.map((a) => (
              <div key={a.id} className="px-4 py-3">
                <div className="text-[11px] text-muted-foreground">
                  {new Date(a.le).toLocaleString("fr-FR", { timeZone: "Africa/Tunis", dateStyle: "short", timeStyle: "short" })} ·{" "}
                  {a.chaines.join(", ")}
                  {a.goulots.length > 0 && ` · goulot : ${a.goulots.map((g) => `${g.chaine} — ${g.poste}`).join(" ; ")}`}
                </div>
                {a.resumeDirection && <div className="mt-1 whitespace-pre-wrap text-[13px]">{a.resumeDirection}</div>}
                <div dir="rtl" className="mt-1 text-right text-[14px] text-muted-foreground">
                  {a.annonce}
                </div>
              </div>
            ))}
          </div>
        </SectionPanel>
      )}
    </>
  );
}
