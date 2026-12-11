/** base64url sans remplissage, en octets et en texte. Pure : Web APIs seulement (Worker et tests Node). */

export function octetsDepuisB64url(s: string): Uint8Array<ArrayBuffer> {
  const std = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = std.length % 4 === 0 ? '' : '='.repeat(4 - (std.length % 4));
  const bin = atob(std + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function b64urlDepuisOctets(o: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < o.length; i++) bin += String.fromCharCode(o[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function octetsDepuisTexte(t: string): Uint8Array<ArrayBuffer> {
  const o = new Uint8Array(new ArrayBuffer(t.length * 3));
  const r = new TextEncoder().encodeInto(t, o);
  return o.slice(0, r.written);
}

export function texteDepuisOctets(o: Uint8Array): string {
  return new TextDecoder().decode(o);
}

export function hexDepuisOctets(o: Uint8Array): string {
  let s = '';
  for (let i = 0; i < o.length; i++) s += (o[i] < 16 ? '0' : '') + o[i].toString(16);
  return s;
}
