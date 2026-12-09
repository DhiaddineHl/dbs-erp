"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { type FactStore, type Facture } from "@/lib/facturation/store";
import { type CoordonneesBancaires, type FactureForm, FACTURE_CSS, buildFactureDocHTML, printDocument } from "@/lib/facturation/print";
import { deviseOu } from "@/lib/domain/montants";
import { DEVISES, TAXES_DEFAUT, TAXES_SANS, calculer, devise as deviseDe, formater, nombre, type Taxes } from "@/lib/facturation/taxes";
import { anneeDe, controleNumero, prochainNumero } from "@/lib/domain/periode";
import { enregistrerClientFactureAction, supprimerClientFactureAction } from "@/lib/actions/facturation";
import type { ClientFacture } from "@/lib/services/facturation";
import { societe, societeComplete } from "@/lib/societe";

/* Facturation — modèle Lassanis Tunisie.
 * Saisie à gauche, la facture se met à jour à droite ; « Imprimer / PDF »
 * pour l'éditer. Devise, FODEC, TVA, droit de timbre, somme en lettres.
 * L'émetteur vient de la fiche société (Paramètres › Société), les clients
 * du répertoire Clients (création / modification possibles ici). */

type LineRow = { modele: string; desig: string; ref: string; couleur: string; qte: string; pu: string };
const ligneVide = (): LineRow => ({ modele: "", desig: "", ref: "", couleur: "", qte: "", pu: "" });

const INCOTERMS = ["EX WORK", "FCA", "FOB", "CIF", "CPT", "DAP", "DDP"];
const PAIEMENTS = ["Virement 60j date de livraison", "Virement 30j fin de mois", "Virement à réception", "Chèque"];
const TYPES = [
  { v: "FACTURE", l: "Facture" },
  { v: "FACTURE D'AVOIR", l: "Facture d'avoir" },
  { v: "FACTURE PROFORMA", l: "Facture proforma" },
];

type Etat = {
  date: string;
  typeDoc: string;
  incoterm: string;
  devise: string;
  clientId: number | null;
  clientNom: string;
  clientAdresse: string;
  clientMf: string;
  livraison: string;
  lignes: LineRow[];
  taxes: Taxes;
  poids: string;
  colis: string;
  mp: string;
  paiement: string;
  matieres: string[];
};

function etatVierge(): Etat {
  return {
    date: new Date().toISOString().slice(0, 10), typeDoc: "FACTURE", incoterm: "EX WORK", devise: "TND",
    clientId: null, clientNom: "", clientAdresse: "", clientMf: "", livraison: "",
    lignes: [ligneVide()], taxes: { ...TAXES_DEFAUT }, poids: "", colis: "", mp: "", paiement: PAIEMENTS[0], matieres: [],
  };
}

/** Facture enregistrée → formulaire. Les anciennes factures (sans devise ni
 * taxes) restent en euros sans taxes ; leurs fournitures et frais d'envoi
 * deviennent des lignes. */
function depuisFacture(f: Facture, clients: ClientFacture[]): Etat {
  const c = clients.find((x) => x.key === f.client);
  const lignes: LineRow[] = (f.lignes ?? []).map((l) => ({
    modele: l.modele || "", desig: l.desig || "", ref: l.ref || "", couleur: l.couleur || "",
    qte: l.qte ? String(l.qte) : "", pu: l.pu ? String(l.pu) : "",
  }));
  if (f.fournitures > 0) lignes.push({ ...ligneVide(), modele: "Fournitures Tunisie", qte: "1", pu: String(f.fournitures) });
  for (const e of f.extras ?? []) if (e.mt) lignes.push({ ...ligneVide(), modele: e.label, qte: "1", pu: String(e.mt) });
  return {
    date: f.date,
    typeDoc: f.type === "avoir" ? "FACTURE D'AVOIR" : f.type === "proforma" ? "FACTURE PROFORMA" : "FACTURE",
    incoterm: f.incoterm || "EX WORK",
    devise: f.devise || "EUR",
    clientId: c?.id ?? null,
    clientNom: f.clientRaw || c?.nom || "",
    clientAdresse: f.clientAdresse || c?.adresse || "",
    clientMf: f.clientMf || c?.mf || "",
    livraison: f.livraison || c?.livraison || "",
    lignes: lignes.length ? lignes : [ligneVide()],
    taxes: f.taxes ? { ...TAXES_SANS, ...f.taxes } : { ...TAXES_SANS },
    poids: f.poids || "", colis: f.colis || "", mp: f.mp || "", paiement: f.paiement || PAIEMENTS[0], matieres: f.matieres || [],
  };
}

export function Generateur({
  store, seed, toast, clients: clientsInit,
}: {
  store: FactStore;
  seed: Facture | null;
  toast: (m: string) => void;
  clients: ClientFacture[];
}) {
  const [clients, setClients] = useState<ClientFacture[]>(clientsInit);
  const [e, setE] = useState<Etat>(() => (seed ? depuisFacture(seed, clientsInit) : etatVierge()));
  const [charge, setCharge] = useState<Facture | null>(seed);
  const [numSaisi, setNumSaisi] = useState<string | null>(seed?.id ?? null);
  const [ficheClient, setFicheClient] = useState<null | { id?: number; nom: string; adresse: string; mf: string; livraison: string; devise: string }>(null);
  const [confirmerSuppr, setConfirmerSuppr] = useState(0);
  /* Coordonnées bancaires : saisies sur la facture, imprimées seulement si
   * l'un des champs est rempli ; gardées d'une facture à l'autre. */
  const [banque, setBanque] = useState<CoordonneesBancaires>({ nom: "", rib: "", swift: "" });
  const [pending, start] = useTransition();
  const maj = (p: Partial<Etat>) => setE((x) => ({ ...x, ...p }));
  const majTaxes = (p: Partial<Taxes>) => setE((x) => ({ ...x, taxes: { ...x.taxes, ...p } }));

  /* numéro : proposé (série par type et par année de la date) tant qu'on ne le tape pas */
  const typeCourant = e.typeDoc.includes("AVOIR") ? "avoir" : e.typeDoc.includes("PROFORMA") ? "proforma" : "facture";
  const docsDuType = [...store.all(), ...store.deleted].filter((f) => f.type === typeCourant);
  const numerosDuType = docsDuType.map((f) => f.id);
  const anneeDate = anneeDe(e.date) || new Date().getFullYear();
  const num = numSaisi ?? prochainNumero(numerosDuType, anneeDate);
  const doublon = docsDuType.find((f) => f.id === num.trim() && !(charge && charge.id === f.id && charge.type === f.type)) ?? null;
  const alerteNumero = doublon
    ? `Le n° ${num} existe déjà (${doublon.clientRaw || doublon.client}, ${doublon.date.split("-").reverse().join("/")}) : l'enregistrer le remplacerait.`
    : controleNumero(num, e.date, numerosDuType.filter((n) => !(charge && n === charge.id)));

  const dev = deviseDe(e.devise);
  const lignesNum = e.lignes.map((l) => ({ modele: l.modele, desig: l.desig, ref: l.ref, couleur: l.couleur, qte: nombre(l.qte), pu: nombre(l.pu) }));
  const c = calculer(lignesNum, e.taxes, e.devise);
  const F = (v: number) => `${formater(v, c.dec)} ${c.sym}`;
  const form: FactureForm = {
    num, date: e.date, typeDoc: e.typeDoc, incoterm: e.incoterm, devise: e.devise, clientNom: e.clientNom,
    clientAdresse: e.clientAdresse, clientMf: e.clientMf, livraison: e.livraison, paiement: e.paiement,
    poids: e.poids, mp: e.mp, colis: e.colis, taxes: e.taxes, lignes: lignesNum, banque,
  };
  const html = buildFactureDocHTML(form);

  const choisirClient = (id: number | null) => {
    const cl = clients.find((x) => x.id === id);
    if (!cl) return maj({ clientId: null });
    maj({ clientId: cl.id, clientNom: cl.nom, clientAdresse: cl.adresse, clientMf: cl.mf, livraison: cl.livraison, ...(cl.devise ? { devise: cl.devise } : {}) });
  };

  const enregistrerClient = () => {
    if (!ficheClient) return;
    start(async () => {
      const r = await enregistrerClientFactureAction(ficheClient);
      if (!r.ok) return toast(`⚠ ${r.error}`);
      const cl = r.client;
      setClients((l) => [...l.filter((x) => x.id !== cl.id), cl].sort((a, b) => a.nom.localeCompare(b.nom, "fr")));
      maj({ clientId: cl.id, clientNom: cl.nom, clientAdresse: cl.adresse, clientMf: cl.mf, livraison: cl.livraison, ...(cl.devise ? { devise: cl.devise } : {}) });
      setFicheClient(null);
      toast("Client enregistré");
    });
  };

  const supprimerClient = () => {
    const cl = clients.find((x) => x.id === e.clientId);
    if (!cl) return;
    if (Date.now() - confirmerSuppr > 3000) {
      setConfirmerSuppr(Date.now());
      return toast(`Cliquez encore pour supprimer « ${cl.nom} »`);
    }
    start(async () => {
      const r = await supprimerClientFactureAction(cl.id);
      if (!r.ok) return toast(`⚠ ${r.error}`);
      setClients((l) => l.filter((x) => x.id !== cl.id));
      maj({ clientId: null });
      toast("Client supprimé");
    });
  };

  const collecter = (): Facture | null => {
    const id = num.trim();
    if (!id) {
      toast("⚠ Indiquez un N° de facture");
      return null;
    }
    const cl = clients.find((x) => x.id === e.clientId);
    const lignes = lignesNum
      .filter((l) => l.modele || l.desig || l.ref || l.qte || l.pu)
      .map((l) => ({ ...l, mt: Math.round(l.qte * l.pu * 10 ** c.dec) / 10 ** c.dec }));
    return {
      id, type: typeCourant, date: e.date || new Date().toISOString().slice(0, 10),
      client: cl?.key ?? "autre", marque: "", clientRaw: e.clientNom,
      pieces: Math.round(c.qte), total: c.ht, fournitures: 0, extras: [], lignes,
      poids: e.poids, mp: e.mp, incoterm: e.incoterm, paiement: e.paiement, matieres: e.matieres,
      // HT, taxes et TTC sont recalculés côté serveur ; ceux-ci servent à l'affichage immédiat.
      tauxTva: c.tvaTaux, montantTva: c.ttc - c.ht, totalTtc: c.ttc,
      devise: deviseOu(e.devise), taxes: e.taxes, colis: e.colis, clientAdresse: e.clientAdresse, clientMf: e.clientMf, livraison: e.livraison,
    };
  };

  const enregistrer = async () => {
    const f = collecter();
    if (!f) return;
    if (doublon && !confirm(`${alerteNumero}\n\nRemplacer quand même ce document ?`)) return;
    const existait = await store.saveFacture(f);
    setCharge(f);
    setNumSaisi(f.id);
    toast(existait ? `Facture ${f.id} mise à jour ✓` : `Facture ${f.id} enregistrée ✓`);
  };

  const nouvelle = () => {
    const garde = { devise: e.devise, clientId: e.clientId, clientNom: e.clientNom, clientAdresse: e.clientAdresse, clientMf: e.clientMf, livraison: e.livraison };
    setE({ ...etatVierge(), ...garde });
    setCharge(null);
    setNumSaisi(null);
    toast("Nouvelle facture");
  };

  const ouvrir = (f: Facture) => {
    setE(depuisFacture(f, clients));
    setCharge(f);
    setNumSaisi(f.id);
  };

  const setLigne = (i: number, k: keyof LineRow, v: string) => maj({ lignes: e.lignes.map((l, j) => (j === i ? { ...l, [k]: v } : l)) });
  const recentes = [...store.all()].sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id)).slice(0, 12);
  const so = societe();

  return (
    <div className="fx-app">
      <style>{FX_UI_CSS + FACTURE_CSS}</style>
      <aside className="fx-panel">
        <div className="fx-bar">
          <button className="fx-btn gold" onClick={() => printDocument(html, "facture", `Facture ${num.replace("/", "-")} — ${e.clientNom}`)}>
            🖨 Imprimer / PDF
          </button>
          <button className="fx-btn" onClick={enregistrer}>
            Enregistrer
          </button>
          <button className="fx-btn alt" onClick={nouvelle}>
            Nouvelle facture
          </button>
        </div>

        <fieldset>
          <legend>Facture</legend>
          <div className="row3">
            <div>
              <label>N° facture</label>
              <input value={num} onChange={(x) => setNumSaisi(x.target.value)} />
            </div>
            <div>
              <label>Date</label>
              <input type="date" value={e.date} onChange={(x) => maj({ date: x.target.value })} />
            </div>
            <div>
              <label>Incoterm</label>
              <input list="fx-incos" value={e.incoterm} onChange={(x) => maj({ incoterm: x.target.value })} />
            </div>
          </div>
          <datalist id="fx-incos">{INCOTERMS.map((i) => <option key={i}>{i}</option>)}</datalist>
          {numSaisi === null && <div className="fx-ok">Numéro suivant de la série {anneeDate}</div>}
          {numSaisi !== null && !charge && (
            <button className="fx-lien" onClick={() => setNumSaisi(null)}>↻ reprendre le numéro suivant</button>
          )}
          {alerteNumero && <div className="fx-err">⚠ {alerteNumero}</div>}
          <div className="row">
            <div>
              <label>Type de document</label>
              <select value={e.typeDoc} onChange={(x) => maj({ typeDoc: x.target.value })}>
                {TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
              </select>
            </div>
            <div>
              <label>Devise</label>
              <select value={e.devise} onChange={(x) => maj({ devise: x.target.value })}>
                {Object.entries(DEVISES).map(([k, d]) => <option key={k} value={k}>{d.libelle}</option>)}
              </select>
            </div>
          </div>
        </fieldset>

        <fieldset>
          <legend>Client</legend>
          <label>Choisir un client</label>
          <select value={e.clientId ?? ""} onChange={(x) => choisirClient(x.target.value ? Number(x.target.value) : null)}>
            <option value="">— saisie libre —</option>
            {clients.map((cl) => <option key={cl.id} value={cl.id}>{cl.nom}</option>)}
          </select>
          <div className="fx-bar">
            <button className="fx-btn sm alt" onClick={() => setFicheClient({ nom: "", adresse: "", mf: "", livraison: "", devise: e.devise })}>+ Nouveau client</button>
            <button
              className="fx-btn sm alt"
              disabled={!e.clientId}
              onClick={() => {
                const cl = clients.find((x) => x.id === e.clientId);
                if (cl) setFicheClient({ id: cl.id, nom: cl.nom, adresse: cl.adresse, mf: cl.mf, livraison: cl.livraison, devise: cl.devise || e.devise });
              }}
            >
              Modifier
            </button>
            <button className="fx-btn sm del" disabled={!e.clientId || pending} onClick={supprimerClient}>Supprimer</button>
          </div>
          {ficheClient ? (
            <div className="fx-fiche">
              <label>Raison sociale</label>
              <input autoFocus value={ficheClient.nom} onChange={(x) => setFicheClient({ ...ficheClient, nom: x.target.value })} />
              <label>Adresse (facturation)</label>
              <textarea value={ficheClient.adresse} onChange={(x) => setFicheClient({ ...ficheClient, adresse: x.target.value })} />
              <div className="row">
                <div>
                  <label>Matricule fiscal</label>
                  <input value={ficheClient.mf} onChange={(x) => setFicheClient({ ...ficheClient, mf: x.target.value })} />
                </div>
                <div>
                  <label>Devise par défaut</label>
                  <select value={ficheClient.devise} onChange={(x) => setFicheClient({ ...ficheClient, devise: x.target.value })}>
                    {Object.keys(DEVISES).map((k) => <option key={k}>{k}</option>)}
                  </select>
                </div>
              </div>
              <label>Adresse de livraison</label>
              <textarea value={ficheClient.livraison} onChange={(x) => setFicheClient({ ...ficheClient, livraison: x.target.value })} />
              <div className="fx-bar">
                <button className="fx-btn sm" disabled={pending} onClick={enregistrerClient}>Enregistrer le client</button>
                <button className="fx-btn sm alt" onClick={() => setFicheClient(null)}>Annuler</button>
              </div>
            </div>
          ) : (
            <>
              <label>Nom (en-tête de la facture)</label>
              <input value={e.clientNom} onChange={(x) => maj({ clientNom: x.target.value })} />
              <label>Adresse de facturation</label>
              <textarea value={e.clientAdresse} onChange={(x) => maj({ clientAdresse: x.target.value })} />
              <div className="row">
                <div>
                  <label>Matricule fiscal</label>
                  <input value={e.clientMf} onChange={(x) => maj({ clientMf: x.target.value })} />
                </div>
                <div />
              </div>
              <label>Adresse de livraison</label>
              <textarea value={e.livraison} onChange={(x) => maj({ livraison: x.target.value })} />
            </>
          )}
        </fieldset>

        <fieldset>
          <legend>Lignes</legend>
          {e.lignes.map((l, i) => (
            <div className="fx-line" key={i}>
              {e.lignes.length > 1 && (
                <button className="fx-btn sm del x" onClick={() => maj({ lignes: e.lignes.filter((_, j) => j !== i) })}>✕</button>
              )}
              <div className="row">
                <div><label>Nom du modèle</label><input value={l.modele} onChange={(x) => setLigne(i, "modele", x.target.value)} /></div>
                <div><label>Désignation</label><input value={l.desig} onChange={(x) => setLigne(i, "desig", x.target.value)} /></div>
              </div>
              <div className="row">
                <div><label>Référence</label><input value={l.ref} onChange={(x) => setLigne(i, "ref", x.target.value)} /></div>
                <div><label>Couleur</label><input value={l.couleur} onChange={(x) => setLigne(i, "couleur", x.target.value)} /></div>
              </div>
              <div className="row">
                <div><label>Quantité</label><input inputMode="decimal" value={l.qte} onChange={(x) => setLigne(i, "qte", x.target.value)} /></div>
                <div><label>P.U. ({dev.sym})</label><input inputMode="decimal" value={l.pu} onChange={(x) => setLigne(i, "pu", x.target.value)} /></div>
              </div>
            </div>
          ))}
          <button className="fx-btn sm alt" onClick={() => maj({ lignes: [...e.lignes, ligneVide()] })}>+ Ajouter une ligne</button>
        </fieldset>

        <fieldset>
          <legend>Taxes</legend>
          <label className="chk"><input type="checkbox" checked={e.taxes.fodecOn} onChange={(x) => majTaxes({ fodecOn: x.target.checked })} /> FODEC sur total HT</label>
          <div className="row">
            <div>
              <label>Taux FODEC (%)</label>
              <input type="number" step="0.01" value={e.taxes.fodecTaux} onChange={(x) => majTaxes({ fodecTaux: nombre(x.target.value) })} />
            </div>
            <div>
              <label>TVA (%)</label>
              <select value={e.taxes.tva} onChange={(x) => majTaxes({ tva: Number(x.target.value) })}>
                <option value={0}>0 % (exonéré)</option>
                <option value={7}>7 %</option>
                <option value={13}>13 %</option>
                <option value={19}>19 %</option>
              </select>
            </div>
          </div>
          <label className="chk"><input type="checkbox" checked={e.taxes.tvaSurFodec} onChange={(x) => majTaxes({ tvaSurFodec: x.target.checked })} /> FODEC inclus dans la base TVA</label>
          <label className="chk"><input type="checkbox" checked={e.taxes.timbreOn} onChange={(x) => majTaxes({ timbreOn: x.target.checked })} /> Droit de timbre</label>
          <label>Montant du timbre (dans la devise de la facture)</label>
          <input type="number" step="0.001" value={e.taxes.timbre} onChange={(x) => majTaxes({ timbre: nombre(x.target.value) })} />
          <label>Mention d&apos;exonération (optionnelle)</label>
          <input value={e.taxes.exoneration} placeholder="ex. Exonération TVA – régime totalement exportateur" onChange={(x) => majTaxes({ exoneration: x.target.value })} />
          <div className="fx-tot">
            <div><span>Total HT</span><b>{F(c.ht)}</b></div>
            {e.taxes.fodecOn && <div><span>FODEC {e.taxes.fodecTaux} %</span><b>{F(c.fodec)}</b></div>}
            <div><span>TVA {c.tvaTaux} % (base {formater(c.baseTva, c.dec)})</span><b>{F(c.tva)}</b></div>
            {e.taxes.timbreOn && <div><span>Droit de timbre</span><b>{F(c.timbre)}</b></div>}
            <div className="ttc"><span>Total TTC</span><b>{F(c.ttc)}</b></div>
          </div>
        </fieldset>

        <fieldset>
          <legend>Expédition</legend>
          <div className="row">
            <div><label>Poids</label><input value={e.poids} onChange={(x) => maj({ poids: x.target.value })} /></div>
            <div><label>Nombre de colis</label><input value={e.colis} onChange={(x) => maj({ colis: x.target.value })} /></div>
          </div>
          <label>Valeur matière première</label>
          <input value={e.mp} onChange={(x) => maj({ mp: x.target.value })} />
          <label>Mode de paiement</label>
          <input list="fx-paies" value={e.paiement} onChange={(x) => maj({ paiement: x.target.value })} />
          <datalist id="fx-paies">{PAIEMENTS.map((p) => <option key={p}>{p}</option>)}</datalist>
        </fieldset>

        <fieldset>
          <legend>Coordonnées bancaires</legend>
          <label>RIB / IBAN</label>
          <input value={banque.rib} onChange={(x) => setBanque((b) => ({ ...b, rib: x.target.value }))} />
          <div className="row">
            <div><label>SWIFT / BIC</label><input value={banque.swift} onChange={(x) => setBanque((b) => ({ ...b, swift: x.target.value }))} /></div>
            <div><label>Banque</label><input value={banque.nom} onChange={(x) => setBanque((b) => ({ ...b, nom: x.target.value }))} /></div>
          </div>
          <span className="fx-muted">Imprimées seulement si l&apos;un des champs est rempli.</span>
        </fieldset>

        <fieldset>
          <legend>Émetteur</legend>
          <div className="fx-emetteur">
            <b>{so.raisonSociale}</b>
            <span>{[so.adresse, so.matriculeFiscal && `MF : ${so.matriculeFiscal}`].filter(Boolean).join(" — ") || "adresse et MF non saisis"}</span>
          </div>
          {!societeComplete(so) && <div className="fx-err">Adresse ou matricule fiscal manquant.</div>}
          <Link className="fx-lien" href="/parametres#societe">Modifier la fiche société (Paramètres) →</Link>
        </fieldset>

        <fieldset>
          <legend>Factures enregistrées</legend>
          <div className="fx-hist">
            {recentes.length === 0 ? (
              <span className="fx-muted">Aucune facture enregistrée.</span>
            ) : (
              recentes.map((f) => (
                <div key={`${f.type}|${f.id}`}>
                  <span><b>{f.id}</b> · {f.clientRaw || f.client} · {f.date.split("-").reverse().join("/")}</span>
                  <button className="fx-btn sm alt" onClick={() => ouvrir(f)}>Ouvrir</button>
                </div>
              ))
            )}
          </div>
          <div className="fx-muted">La liste complète est dans l&apos;onglet Registre.</div>
        </fieldset>
      </aside>

      <main className="fx-stage">
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </main>
    </div>
  );
}

/* Panneau de saisie (repris du modèle Lassanis), limité au générateur. */
const FX_UI_CSS = `
.fx-app{--navy:#0f1d3a;--gold:#c9a227;--line:#e3e6ec;--muted:#8a93a3;--red:#b3261e;display:grid;grid-template-columns:420px 1fr;gap:0;background:#eef0f4;border:1px solid var(--line);border-radius:10px;overflow:hidden;font:14px/1.45 Arial,Helvetica,sans-serif;color:#1c2333}
.fx-app *{box-sizing:border-box;min-width:0}
.fx-panel{background:#fff;border-right:1px solid var(--line);padding:16px 16px 40px;overflow:auto;max-height:calc(100vh - 170px)}
.fx-panel fieldset{border:1px solid var(--line);border-radius:8px;margin:0 0 14px;padding:10px 12px 12px}
.fx-panel legend{font-weight:700;font-size:12px;letter-spacing:.04em;color:var(--navy);padding:0 6px;text-transform:uppercase}
.fx-panel label{display:block;font-size:12px;color:#4a5366;margin:6px 0 2px}
.fx-panel input,.fx-panel select,.fx-panel textarea{width:100%;font:inherit;font-size:14px;padding:7px 8px;border:1px solid #cfd4dd;border-radius:6px;background:#fff}
.fx-panel textarea{resize:vertical;min-height:52px}
.fx-panel input:focus,.fx-panel select:focus,.fx-panel textarea:focus{outline:2px solid var(--gold);outline-offset:0;border-color:var(--gold)}
.fx-panel .row{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.fx-panel .row3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
.fx-panel .chk{display:flex;align-items:center;gap:8px;margin:8px 0 2px;font-size:13px;color:#1c2333}
.fx-panel .chk input{width:auto}
.fx-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--navy);background:var(--navy);color:#fff;border-radius:6px;padding:8px 12px;font:inherit;font-size:13px;cursor:pointer}
.fx-btn:disabled{opacity:.45;cursor:default}
.fx-btn.alt{background:#fff;color:var(--navy)}
.fx-btn.gold{background:var(--gold);border-color:var(--gold);color:#1c2333;font-weight:700}
.fx-btn.sm{padding:4px 8px;font-size:12px}
.fx-btn.del{background:#fff;color:var(--red);border-color:#e6b9b5}
.fx-bar{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}
.fx-line{border:1px dashed #d4d8e0;border-radius:6px;padding:8px;margin-bottom:8px;position:relative}
.fx-line .x{position:absolute;top:6px;right:6px}
.fx-fiche{border:1px solid var(--gold);border-radius:6px;padding:6px 8px;background:#fffdf5}
.fx-tot{background:#f6f7f9;border-radius:6px;padding:8px 10px;font-size:13px;margin-top:8px}
.fx-tot div{display:flex;justify-content:space-between}
.fx-tot b{color:var(--navy)}
.fx-tot .ttc{border-top:1px solid #ddd;margin-top:4px;padding-top:4px}
.fx-hist{max-height:180px;overflow:auto;font-size:12px}
.fx-hist div{display:flex;justify-content:space-between;align-items:center;gap:6px;padding:4px 0;border-bottom:1px solid var(--line)}
.fx-hist span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fx-emetteur{display:flex;flex-direction:column;font-size:12.5px;gap:2px}
.fx-muted{color:var(--muted);font-size:12px}
.fx-ok{color:#1f7a4d;font-size:11px;margin-top:4px}
.fx-err{color:var(--red);font-size:11.5px;font-weight:600;margin-top:4px}
.fx-lien{background:none;border:0;padding:0;margin-top:6px;color:var(--navy);text-decoration:underline;font-size:12px;cursor:pointer;display:inline-block}
.fx-stage{padding:24px;overflow:auto;max-height:calc(100vh - 170px)}
@media(max-width:1100px){.fx-app{grid-template-columns:1fr}.fx-panel,.fx-stage{max-height:none}.fx-stage{padding:10px}}
`;
