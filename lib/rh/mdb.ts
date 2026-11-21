import "server-only";
import MDBReader from "mdb-reader";
import { assembler, DU_DEFAUT, separerNomPointeuse, sexeDe, type Assemble, type UtilPointeuse } from "./import";

/* Lecture du fichier Access (.mdb) du logiciel ZKTeco — tables USERINFO et
 * CHECKINOUT, comme mdb_import.parse. Pur JavaScript : aucun moteur Microsoft,
 * aucun programme à installer sur le serveur. */

const pad = (n: number) => String(n).padStart(2, "0");

/** Les dates Access sont « naïves » (heure de l'usine, sans fuseau) ; le
 * lecteur les rend comme si c'était de l'UTC : on relit donc en UTC. */
function texteDate(v: unknown): string {
  if (v instanceof Date && !isNaN(v.getTime())) {
    return (
      `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())} ` +
      `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}`
    );
  }
  return String(v ?? "");
}

function colonne(row: Record<string, unknown>, nom: string): unknown {
  if (nom in row) return row[nom];
  const bas = nom.toLowerCase();
  for (const k of Object.keys(row)) if (k.toLowerCase() === bas) return row[k];
  return undefined;
}

export function lireMdb(buffer: Buffer, du = DU_DEFAUT, au?: string | null): Assemble {
  let reader: MDBReader;
  try {
    reader = new MDBReader(buffer);
  } catch (e) {
    throw new Error(`Fichier .mdb illisible : ${e instanceof Error ? e.message : e}`);
  }
  const noms = reader.getTableNames();
  const table = (n: string) => {
    const t = noms.find((x) => x.toUpperCase() === n);
    if (!t) throw new Error(`Table ${n} absente : ce fichier n'est pas une base de la pointeuse ZKTeco (attBackup.mdb).`);
    return reader.getTable(t).getData() as Record<string, unknown>[];
  };
  const U = table("USERINFO");
  const C = table("CHECKINOUT");
  const users = new Map<string, UtilPointeuse>();
  for (const r of U) {
    const uid = String(colonne(r, "USERID") ?? "");
    const s = separerNomPointeuse(String(colonne(r, "Name") ?? ""));
    users.set(uid, {
      badge: String(colonne(r, "Badgenumber") || uid),
      nom: s.nom,
      prenom: s.prenom,
      sexe: sexeDe(colonne(r, "Gender")),
    });
  }
  const checkins: [string, string][] = C.map((r) => [String(colonne(r, "USERID") ?? ""), texteDate(colonne(r, "CHECKTIME"))]);
  return assembler(users, checkins, du, au);
}
