import { AlertTriangle, CalendarClock, Factory, Gauge, PackageSearch, Shuffle } from "lucide-react";
import { SectionPanel } from "@/components/shared/section-panel";
import type { PlanCharge } from "@/lib/services/plan-charge";
import { Kpi, Tuiles } from "../aval/ui";
import { AffecterCommande, CapaciteAtelier, ReglagesPlan, type ChoixAtelier } from "./plan-charge-client";

/* Plan de charge : capacités, fins d'en-cours, nouvelles dates, propositions
 * d'atelier et points à vérifier. Les commandes sont désignées par leur
 * modèle et leur client, jamais par leur numéro d'OF. */

const nb = new Intl.NumberFormat("fr-FR");
const dateFr = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "—");
const TH = "px-3 py-2 text-left";
const THR = "px-3 py-2 text-right";
const TD = "px-3 py-1.5";
const TDR = "px-3 py-1.5 text-right tabular-nums";

function Tableau({ entetes, vide, children }: { entetes: React.ReactNode; vide: string | null; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b bg-muted/40 text-[10.5px] uppercase text-muted-foreground">{entetes}</tr>
        </thead>
        <tbody>
          {vide ? (
            <tr>
              <td colSpan={20} className="py-6 text-center text-muted-foreground">
                {vide}
              </td>
            </tr>
          ) : (
            children
          )}
        </tbody>
      </table>
    </div>
  );
}

const Modele = ({ modele, detail }: { modele: string; detail?: string }) => (
  <>
    <div className="font-semibold">{modele || "Modèle sans nom"}</div>
    {detail ? <div className="text-[10px] text-muted-foreground">{detail}</div> : null}
  </>
);

export function PlanChargeSections({ plan }: { plan: PlanCharge }) {
  const { reglages } = plan;
  const choix: ChoixAtelier[] = plan.candidats
    .filter((c) => c.faconnierId != null)
    .map((c) => ({ faconnierId: c.faconnierId as number, atelier: c.atelier, libreLe: c.libreLe, capacite: c.capacite }))
    .sort((a, b) => a.libreLe.localeCompare(b.libreLe) || a.atelier.localeCompare(b.atelier));
  const aVerifier = plan.avancementNonSaisi.length + plan.tissuDormant.length + plan.ecartsRecus.length;

  return (
    <>
      <Tuiles>
        <Kpi label="Commandes en retard" valeur={String(plan.retards.length)} tone={plan.retards.length ? "danger" : "success"} sub="date d'export dépassée, non exportées" />
        <Kpi
          label="DBS libre le"
          valeur={plan.interne?.reste ? dateFr(plan.interne.libreLe) : "dès maintenant"}
          tone="brand"
          sub={plan.interne ? `${nb.format(plan.interne.reste)} pcs à ${nb.format(plan.interne.capacite)}/jour` : undefined}
        />
        <Kpi label="Sans atelier" valeur={String(plan.propositions.length)} tone={plan.propositions.length ? "warning" : "neutral"} sub="commandes à confier" />
        <Kpi label="Points à vérifier" valeur={String(aVerifier)} tone={aVerifier ? "warning" : "success"} sub="avancement, tissu, réceptions" />
      </Tuiles>

      {/* ── 1 · retards ── */}
      <SectionPanel
        title="Commandes en retard et nouvelle date à annoncer"
        icon={<CalendarClock className="size-4" />}
        actions={<ReglagesPlan reglages={reglages} />}
        flush
      >
        <Tableau
          vide={plan.retards.length ? null : "Aucune commande en retard."}
          entetes={
            <>
              <th className={TH}>Modèle</th>
              <th className={TH}>Client</th>
              <th className={TH}>Atelier</th>
              <th className={THR}>Reste</th>
              <th className={THR}>Export prévu</th>
              <th className={THR}>Retard</th>
              <th className={THR}>Tissu reçu le</th>
              <th className={THR}>Nouvelle date</th>
              <th className={THR}>Fin de production</th>
            </>
          }
        >
          {plan.retards.map((r) => (
            <tr key={r.id} className="border-b last:border-0">
              <td className={TD}>
                <Modele modele={r.modele} />
              </td>
              <td className={TD}>{r.client || "—"}</td>
              <td className={TD}>{r.atelier || <span className="text-[var(--danger-d)]">sans atelier</span>}</td>
              <td className={TDR}>{nb.format(Math.max(0, r.qte - r.produit))}</td>
              <td className={TDR}>{dateFr(r.dateExport)}</td>
              <td className={`${TDR} font-semibold text-[var(--danger-d)]`}>{r.joursRetard} j</td>
              <td className={TDR}>{r.tissuRecuLe ? dateFr(r.tissuRecuLe) : <span className="text-muted-foreground">non reçu</span>}</td>
              <td className={`${TDR} font-bold text-brand`}>{r.dateProposee ? dateFr(r.dateProposee) : r.dateDepassee ? <span className="text-warning-foreground">à fixer</span> : "—"}</td>
              <td className={TDR}>{r.finPrevue ? dateFr(r.finPrevue) : "—"}</td>
            </tr>
          ))}
        </Tableau>
        <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
          Nouvelle date = arrivée réelle du tissu + {reglages.delaiSemaines}{" "}semaines, reportée au jour ouvré suivant si elle tombe un
          week-end ou un jour férié. « À fixer » : cette date est déjà passée, choisissez-la d&apos;après la fin de production. La fin de production est calculée à la capacité de l&apos;atelier.
        </p>
      </SectionPanel>

      {/* ── 2 · capacité et fin d'en-cours ── */}
      <SectionPanel title="Capacité et fin de l'en-cours par atelier" icon={<Gauge className="size-4" />} flush>
        <Tableau
          vide={plan.ateliers.length ? null : "Aucun atelier."}
          entetes={
            <>
              <th className={TH}>Atelier</th>
              <th className={TH}>Spécialité</th>
              <th className={THR}>Capacité / jour</th>
              <th className={THR}>Commandes</th>
              <th className={THR}>Reste à produire</th>
              <th className={THR}>Libre le</th>
            </>
          }
        >
          {plan.ateliers.map((a) => (
            <tr key={a.atelier} className={`border-b last:border-0 ${a.interne ? "bg-brand/5" : ""}`}>
              <td className={`${TD} font-semibold`}>{a.atelier}</td>
              <td className={TD}>{a.specialite || <span className="text-muted-foreground">—</span>}</td>
              <td className={TDR}>
                {a.interne || a.faconnierId == null ? (
                  nb.format(a.capacite)
                ) : (
                  <CapaciteAtelier faconnierId={a.faconnierId} valeur={a.capaciteSaisie ? a.capacite : null} defaut={reglages.capaciteDefaut} />
                )}
              </td>
              <td className={TDR}>{a.nbCommandes || "—"}</td>
              <td className={TDR}>{a.reste ? nb.format(a.reste) : "—"}</td>
              <td className={`${TDR} font-semibold`}>{a.reste ? dateFr(a.libreLe) : <span className="text-success-foreground">libre</span>}</td>
            </tr>
          ))}
        </Tableau>
        <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
          {reglages.samedi ? "Du lundi au samedi" : "Du lundi au vendredi"}, hors jours fériés. Les commandes en retard passent en premier,
          puis par date d&apos;export. Capacité vide = {nb.format(reglages.capaciteDefaut)}{" "}pcs/jour ; 0 = l&apos;atelier n&apos;est jamais proposé.
          DBS : {nb.format(reglages.capaciteInterne)} pcs/jour (réglages).
        </p>
      </SectionPanel>

      {/* ── 3 · propositions ── */}
      <SectionPanel title="Commandes sans atelier : proposition" icon={<Shuffle className="size-4" />} flush>
        <Tableau
          vide={plan.propositions.length ? null : choix.length ? "Toutes les commandes en cours ont un atelier." : "Aucun atelier disponible (capacités à 0)."}
          entetes={
            <>
              <th className={TH}>Modèle</th>
              <th className={TH}>Client</th>
              <th className={THR}>Reste</th>
              <th className={THR}>Export prévu</th>
              <th className={TH}>Atelier proposé</th>
              <th className={THR}>Début</th>
              <th className={THR}>Fin</th>
              <th className={THR}>Affecter</th>
            </>
          }
        >
          {plan.propositions.map((p) => (
            <tr key={p.id} className="border-b last:border-0">
              <td className={TD}>
                <Modele modele={p.modele} detail={[p.refArticle, p.couleur].filter(Boolean).join(" · ")} />
              </td>
              <td className={TD}>{p.client || "—"}</td>
              <td className={TDR}>{nb.format(p.reste)}</td>
              <td className={TDR}>
                {dateFr(p.dateExport)}
                {p.joursRetard ? <div className="text-[10px] text-[var(--danger-d)]">{p.joursRetard} j de retard</div> : null}
              </td>
              <td className={TD}>
                <div className="font-semibold">{p.atelier}</div>
                {p.specialite ? <div className="text-[10px] text-muted-foreground">{p.specialite}</div> : null}
              </td>
              <td className={TDR}>{dateFr(p.debut)}</td>
              <td className={`${TDR} font-semibold`}>{dateFr(p.fin)}</td>
              <td className={TDR}>
                <AffecterCommande commandeId={p.id} proposeId={p.faconnierId} choix={choix} />
              </td>
            </tr>
          ))}
        </Tableau>
        <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
          L&apos;atelier proposé est celui qui peut finir le plus tôt. Rien n&apos;est affecté sans votre clic sur « Affecter ».
        </p>
      </SectionPanel>

      {/* ── 4 · en-cours DBS ── */}
      <SectionPanel title={`En-cours ${plan.interne?.atelier ?? "DBS"} par client et modèle`} icon={<Factory className="size-4" />} flush>
        <Tableau
          vide={plan.enCoursInterne.length ? null : "Aucune commande en cours dans l'usine."}
          entetes={
            <>
              <th className={TH}>Client / modèle</th>
              <th className={THR}>Qté</th>
              <th className={THR}>Produit</th>
              <th className={THR}>Reste</th>
              <th className={THR}>Export prévu</th>
              <th className={THR}>Début</th>
              <th className={THR}>Fin estimée</th>
            </>
          }
        >
          {plan.enCoursInterne.map((g) => [
            <tr key={`c-${g.client}`} className="border-b bg-muted/30 font-bold">
              <td className={TD}>{g.client}</td>
              <td className={TDR}>{nb.format(g.qte)}</td>
              <td className={TDR}>{nb.format(g.produit)}</td>
              <td className={TDR}>{nb.format(g.reste)}</td>
              <td className={TDR} />
              <td className={TDR} />
              <td className={TDR}>{g.reste ? dateFr(g.fin) : "terminé"}</td>
            </tr>,
            ...g.modeles.map((m, i) => (
              <tr key={`m-${g.client}-${i}`} className="border-b last:border-0">
                <td className={`${TD} pl-7`}>
                  <Modele modele={m.modele} detail={[m.refArticle, m.couleur].filter(Boolean).join(" · ")} />
                </td>
                <td className={TDR}>{nb.format(m.qte)}</td>
                <td className={TDR}>{nb.format(m.produit)}</td>
                <td className={TDR}>{nb.format(m.reste)}</td>
                <td className={`${TDR} ${m.joursRetard ? "text-[var(--danger-d)]" : ""}`}>{dateFr(m.dateExport)}</td>
                <td className={TDR}>{m.reste ? dateFr(m.debut) : "—"}</td>
                <td className={`${TDR} font-semibold`}>{m.reste ? dateFr(m.fin) : "terminé"}</td>
              </tr>
            )),
          ])}
        </Tableau>
      </SectionPanel>

      {/* ── 6-8 · points à vérifier ── */}
      <SectionPanel title="Points à vérifier" icon={<AlertTriangle className="size-4" />}>
        <div className="grid gap-5">
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase text-muted-foreground">
              Avancement jamais saisi ({plan.avancementNonSaisi.length})
            </div>
            <Tableau
              vide={plan.avancementNonSaisi.length ? null : `Aucune commande lancée depuis plus de ${reglages.joursSansAvancement} jours sans avancement.`}
              entetes={
                <>
                  <th className={TH}>Modèle</th>
                  <th className={TH}>Client</th>
                  <th className={TH}>Atelier</th>
                  <th className={THR}>Qté</th>
                  <th className={THR}>Lancée le</th>
                  <th className={THR}>Sans saisie depuis</th>
                </>
              }
            >
              {plan.avancementNonSaisi.map((a) => (
                <tr key={a.id} className="border-b last:border-0">
                  <td className={TD}>
                    <Modele modele={a.modele} />
                  </td>
                  <td className={TD}>{a.client || "—"}</td>
                  <td className={TD}>{a.atelier || "—"}</td>
                  <td className={TDR}>{nb.format(a.qte)}</td>
                  <td className={TDR}>{dateFr(a.lanceeLe)}</td>
                  <td className={`${TDR} font-semibold text-warning-foreground`}>{a.jours} j</td>
                </tr>
              ))}
            </Tableau>
          </div>

          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase text-muted-foreground">
              Tissu chez un façonnier sans commande en cours ({plan.tissuDormant.length})
            </div>
            <Tableau
              vide={plan.tissuDormant.length ? null : "Aucun tissu dormant chez les façonniers."}
              entetes={
                <>
                  <th className={TH}>Façonnier</th>
                  <th className={THR}>Rouleaux</th>
                  <th className={THR}>Métrage</th>
                  <th className={THR}>Sorti depuis le</th>
                  <th className={THR}>Depuis</th>
                </>
              }
            >
              {plan.tissuDormant.map((t) => (
                <tr key={t.atelier} className="border-b last:border-0">
                  <td className={`${TD} font-semibold`}>{t.atelier}</td>
                  <td className={TDR}>{t.rouleaux}</td>
                  <td className={TDR}>
                    {nb.format(Math.round(t.metrage))} {t.unite}
                  </td>
                  <td className={TDR}>{dateFr(t.premiereSortie)}</td>
                  <td className={`${TDR} font-semibold text-warning-foreground`}>{t.jours} j</td>
                </tr>
              ))}
            </Tableau>
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase text-muted-foreground">
              <PackageSearch className="size-3.5" />
              Pièces déclarées produites mais pas reçues ({plan.ecartsRecus.length})
            </div>
            <Tableau
              vide={plan.ecartsRecus.length ? null : "Toutes les pièces déclarées produites ont été reçues."}
              entetes={
                <>
                  <th className={TH}>Modèle</th>
                  <th className={TH}>Client</th>
                  <th className={TH}>Façonnier</th>
                  <th className={THR}>Qté</th>
                  <th className={THR}>Produit</th>
                  <th className={THR}>Reçu</th>
                  <th className={THR}>À recevoir</th>
                </>
              }
            >
              {plan.ecartsRecus.map((e) => (
                <tr key={e.id} className="border-b last:border-0">
                  <td className={TD}>
                    <Modele modele={e.modele} detail={e.complet ? "production terminée" : undefined} />
                  </td>
                  <td className={TD}>{e.client || "—"}</td>
                  <td className={TD}>{e.atelier || "—"}</td>
                  <td className={TDR}>{nb.format(e.qte)}</td>
                  <td className={TDR}>{nb.format(e.produit)}</td>
                  <td className={TDR}>{nb.format(e.recu)}</td>
                  <td className={`${TDR} font-semibold text-[var(--danger-d)]`}>{nb.format(e.ecart)}</td>
                </tr>
              ))}
            </Tableau>
          </div>
        </div>
      </SectionPanel>
    </>
  );
}
