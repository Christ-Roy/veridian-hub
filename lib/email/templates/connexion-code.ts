// Code de connexion envoyé à l'adresse qui demande à se connecter (15/12). Le code et le lien portent le même code.
export function renderConnexionCodeEmail({ code, lien, minutes }: { code: string; lien: string; minutes: number }): { subject: string; html: string; text: string } {
  const subject = 'Votre code de connexion à Veridian';
  const corps = `Vous avez demandé à vous connecter à Veridian sans mot de passe. Saisissez ce code, ou ouvrez le lien ci-dessous :`;
  const fin = `Ce code est valable ${minutes} minutes et ne sert qu'une fois. Si vous n'avez rien demandé, ignorez ce message : sans ce code, personne ne peut entrer.`;
  return {
    subject,
    text: `${corps}\n\n${code}\n\n${lien}\n\n${fin}\n`,
    html: `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8" /><title>${subject}</title></head><body style="margin:0;padding:24px;background:#f6f8fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:8px;"><tr><td style="padding:24px 24px 8px;font-size:20px;font-weight:600;">Veridian</td></tr><tr><td style="padding:8px 24px;font-size:14px;line-height:22px;color:#475569;">${corps}</td></tr><tr><td style="padding:16px 24px;font-size:28px;font-weight:700;letter-spacing:8px;font-family:Menlo,Consolas,monospace;">${code}</td></tr><tr><td style="padding:0 24px 16px;"><a href="${lien}" style="display:inline-block;padding:10px 18px;background:#0f172a;color:#ffffff;border-radius:6px;text-decoration:none;font-size:14px;">Me connecter</a></td></tr><tr><td style="padding:8px 24px 24px;font-size:12px;line-height:18px;color:#64748b;">${fin}</td></tr></table></body></html>`,
  };
}
