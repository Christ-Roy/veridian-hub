/**
 * La carte de connexion (16/12, Robert : « C'est horrible ce que vous avez fait sur la page login ») :
 * le mot de passe OU le code par mail, jamais les deux formulaires empilés ; un seul bouton principal visible.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CarteConnexion } from '@/components/auth/CodeConnexion';

let params = new URLSearchParams();
vi.mock('next-auth/react', () => ({ signIn: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => params,
}));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const principaux = (c: HTMLElement) => c.querySelectorAll('button[type="submit"]');

describe('CarteConnexion', () => {
  beforeEach(() => {
    params = new URLSearchParams();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, methode: 'code' }), { status: 200 })));
  });

  it('au départ : le mot de passe seul, un seul bouton principal, le code proposé en alternative', () => {
    const { container } = render(<CarteConnexion allowEmail allowOauth />);
    expect(principaux(container)).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Se connecter$/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Me connecter|Recevoir mon code/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Recevoir un code par mail/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Créer un compte/ })).toBeTruthy();
  });

  it('le code REMPLACE le formulaire, reprend l’adresse saisie, et le retour rend le mot de passe', () => {
    const { container } = render(<CarteConnexion allowEmail allowOauth />);
    fireEvent.change(screen.getByLabelText(/^Email$/), { target: { value: 'eleve@exemple.fr' } });
    fireEvent.click(screen.getByRole('button', { name: /Recevoir un code par mail/ }));
    expect(principaux(container)).toHaveLength(1);
    expect(screen.queryByLabelText(/Mot de passe/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Continuer avec Google/ })).toBeNull();
    expect((screen.getByLabelText(/^Email$/) as HTMLInputElement).value).toBe('eleve@exemple.fr');
    expect(screen.getByRole('button', { name: /Recevoir mon code/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Revenir au mot de passe/ }));
    expect(screen.getByRole('button', { name: /^Se connecter$/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Recevoir mon code/ })).toBeNull();
  });

  it('après la demande : le code seul, « Me connecter » seul bouton principal', async () => {
    const { container } = render(<CarteConnexion allowEmail allowOauth />);
    fireEvent.click(screen.getByRole('button', { name: /Recevoir un code par mail/ }));
    fireEvent.change(screen.getByLabelText(/^Email$/), { target: { value: 'eleve@exemple.fr' } });
    fireEvent.click(screen.getByRole('button', { name: /Recevoir mon code/ }));
    expect(await screen.findByLabelText(/Code à 6 chiffres/)).toBeTruthy();
    expect(principaux(container)).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Me connecter/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Revenir au mot de passe/ })).toBeTruthy();
  });

  it('?methode=code ouvre le code d’emblée (lien d’une procédure)', () => {
    params = new URLSearchParams('methode=code');
    render(<CarteConnexion allowEmail allowOauth />);
    expect(screen.getByRole('button', { name: /Recevoir mon code/ })).toBeTruthy();
    expect(screen.queryByLabelText(/Mot de passe/)).toBeNull();
  });

  it('sans OAuth (staging) : le code reste proposé', () => {
    render(<CarteConnexion allowEmail allowOauth={false} />);
    expect(screen.getByRole('button', { name: /Recevoir un code par mail/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Continuer avec Google/ })).toBeNull();
  });
});
