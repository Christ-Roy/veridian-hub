import { Metadata } from 'next';
import Link from 'next/link';

import { Card, CardContent } from '@/components/ui/card';

/**
 * SUPPORT — page publique (06/12) : l'annuaire d'apps de ChatGPT exige une URL de support HTTPS ; elle sert aussi à tout client.
 * L'adresse est celle déjà publiée dans les mentions légales et la politique de confidentialité.
 */
export const metadata: Metadata = {
  title: 'Support',
  description: 'Aide et contact Veridian : votre compte, vos apps, votre assistant IA connecté (ChatGPT, Claude) et vos données.',
  alternates: { canonical: 'https://app.veridian.site/support' },
};

const CONTACT = 'robert.brunon@veridian.site';

export default function SupportPage() {
  return (
    <div className="container max-w-3xl py-12 px-4">
      <div className="space-y-8">
        <div className="space-y-2 text-center">
          <h1 className="text-4xl font-bold tracking-tight">Support</h1>
          <p className="text-muted-foreground">Une question sur votre compte, vos apps ou votre assistant IA : écrivez-nous.</p>
        </div>

        <Card>
          <CardContent className="space-y-6 p-6 text-sm leading-relaxed">
            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Nous contacter</h2>
              <p>
                Par courriel : <a className="underline" href={`mailto:${CONTACT}`}>{CONTACT}</a>. Nous répondons sous deux jours ouvrés,
                en français ou en anglais. Indiquez l'adresse de votre compte Veridian, jamais votre mot de passe.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Relier votre assistant IA</h2>
              <p>
                ChatGPT, Claude, Cursor ou VS Code se relient à votre compte par notre connecteur MCP, à l'adresse{' '}
                <code>https://app.veridian.site/api/mcp</code>. Vous vous connectez à Veridian, vous autorisez l'accès, et votre
                assistant travaille dans vos apps. Le pas à pas est sur la page <Link className="underline" href="/dashboard/ia">Assistants IA</Link>.
              </p>
              <p>
                Pour couper un assistant : <Link className="underline" href="/dashboard/ia">Assistants IA</Link>, ou les réglages de
                l'assistant ; l'accès cesse aussitôt.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Vos données</h2>
              <p>
                Ce que nous gardons, ce que reçoit votre assistant et vos droits : <Link className="underline" href="/privacy">politique de
                confidentialité</Link>. Conditions d'utilisation : <Link className="underline" href="/terms">conditions</Link>. Éditeur :{' '}
                <Link className="underline" href="/legal">mentions légales</Link>.
              </p>
            </section>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
