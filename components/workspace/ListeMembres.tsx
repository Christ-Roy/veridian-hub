/** Liste des personnes qui agissent dans l'espace (tenant_members, lecture seule). */
export type MembreListe = { email: string; role: 'owner' | 'admin' | 'member'; origine: string | null; depuis: string };

const ROLE: Record<MembreListe['role'], string> = { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre' };
const ORIGINE: Record<string, string> = { invitation: 'invité', operateur: 'ajouté par Veridian', reprise: 'déjà membre dans une app', preinscription: 'invité, rattaché à sa première connexion', federation: 'via le fournisseur de l\'organisation' };

export function ListeMembres({ membres }: { membres: MembreListe[] }) {
  return (
    <ul className="divide-y" aria-label="Membres de l'espace">
      {membres.map((m) => (
        <li key={m.email} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <span className="font-medium">{m.email}</span>
          <span className="text-muted-foreground">
            {ROLE[m.role]}
            {m.origine ? `, ${ORIGINE[m.origine] ?? m.origine}` : ''}, depuis le {new Date(m.depuis).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}
          </span>
        </li>
      ))}
    </ul>
  );
}
