// Page d'arrivée du lien du mail de connexion (15/12). Elle ne connecte rien d'elle-même : le bouton valide le code par la voie d'Auth.js.

import { Card } from '@/components/ui/card';
import { CodeLien } from '@/components/auth/CodeConnexion';

export const dynamic = 'force-dynamic';

export default async function CodeConnexionPage({ searchParams }: { searchParams: Promise<{ e?: string; c?: string }> }) {
  const { e, c } = await searchParams;
  const valable = typeof e === 'string' && e.length > 3 && e.length <= 254 && typeof c === 'string' && /^\d{6}$/.test(c);

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md p-8 space-y-4">
        <h1 className="text-xl font-semibold">Se connecter à Veridian</h1>
        {valable ? (
          <CodeLien email={e} code={c} />
        ) : (
          <p className="text-sm text-muted-foreground">Ce lien est incomplet. Demandez un nouveau code depuis la page de connexion.</p>
        )}
      </Card>
    </div>
  );
}
