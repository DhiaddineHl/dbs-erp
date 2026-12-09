import { requireAdmin } from "@/lib/auth/server";
import { listUsers } from "@/lib/services/users";
import { getPermMatrix, getSetting, listRoles } from "@/lib/services/permissions";
import { listTauxChange } from "@/lib/services/taux-change";
import { getSociete } from "@/lib/services/societe";
import { ParametresClient } from "./parametres-client";

export default async function ParametresPage() {
  // Admins only — non-admins are bounced to the cockpit.
  await requireAdmin();
  const [users, matrix, roles, prixFacon, taux, societe] = await Promise.all([
    listUsers(),
    getPermMatrix(),
    listRoles(),
    getSetting<number>("prixFacon", 3.5),
    listTauxChange(),
    getSociete(),
  ]);

  return (
    <ParametresClient users={users} matrix={matrix} roles={roles} prixFacon={prixFacon} taux={taux} societe={societe} />
  );
}
