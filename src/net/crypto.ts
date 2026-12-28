/**
 * Messages travel through public relays that anyone can listen to, so nothing readable is sent.
 *
 * Two layers: a room key derived from the room code hides everything from outsiders, and inside
 * it a key shared by one guest and the host hides that guest's hand from the other players.
 */
const te = new TextEncoder()
const td = new TextDecoder()

// No 0/O, 1/I/L: codes get read out over the phone.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const CODE_LENGTH = 6

export function newCode(): string {
  let out = ''
  while (out.length < CODE_LENGTH) {
    const byte = crypto.getRandomValues(new Uint8Array(1))[0]!
    if (byte < 248) out += CODE_ALPHABET[byte % 31]
  }
  return out
}

/** Tidies typed input: case, spaces and dashes don't matter. */
export const cleanCode = (raw: string): string =>
  [...raw.toUpperCase()].filter((c) => CODE_ALPHABET.includes(c)).join('').slice(0, CODE_LENGTH)

/** The room code someone typed, or the one in an invite link they pasted instead. Empty if there is none. */
export function typedCode(raw: string): string {
  const code = [...raw.slice(raw.lastIndexOf('#') + 1).toUpperCase()].filter((c) => CODE_ALPHABET.includes(c)).join('')
  // Not cut to size: the start of some other text would pass for the code of a room that isn't there.
  return isCode(code) ? code : ''
}

export const isCode = (code: string): boolean => cleanCode(code) === code && code.length === CODE_LENGTH

export const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))
export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
const toHex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

export interface RoomSecret {
  /** Topic prefix. Derived from the code, but doesn't reveal it. */
  topic: string
  key: CryptoKey
}

export async function roomSecret(code: string): Promise<RoomSecret> {
  const base = await crypto.subtle.importKey('raw', te.encode(code), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('durak-room-v1'), iterations: 200_000 },
      base,
      384,
    ),
  )
  return {
    topic: `durak/${toHex(bits.slice(0, 16))}`,
    key: await crypto.subtle.importKey('raw', bits.slice(16), 'AES-GCM', false, ['encrypt', 'decrypt']),
  }
}

/** Random bytes at the start of everything that is sealed. */
export const IV = 12

const EC = { name: 'ECDH', namedCurve: 'P-256' }

/** A person in a room. The id is a fingerprint of the public key, so it can't be claimed by others. */
export interface Identity {
  id: string
  pub: string
  privateKey: CryptoKey
}
/** An identity in a form that can be stored. Holds the private key, so it never leaves this browser. */
export interface SavedIdentity {
  id: string
  pub: string
  jwk: JsonWebKey
}

export async function fingerprint(pub: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', fromBase64(pub))).slice(0, 8))
}

export async function newIdentity(): Promise<SavedIdentity> {
  const pair = await crypto.subtle.generateKey(EC, true, ['deriveKey'])
  const pub = toBase64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  return { id: await fingerprint(pub), pub, jwk: await crypto.subtle.exportKey('jwk', pair.privateKey) }
}

export async function loadIdentity(saved: SavedIdentity): Promise<Identity> {
  const privateKey = await crypto.subtle.importKey('jwk', saved.jwk, EC, false, ['deriveKey'])
  return { id: saved.id, pub: saved.pub, privateKey }
}

export async function sharedKey(me: Identity, theirPub: string): Promise<CryptoKey> {
  const pub = await crypto.subtle.importKey('raw', fromBase64(theirPub), EC, false, [])
  return crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, me.privateKey, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
}

/** `context` must match when opening; it pins a message to the topic it was sent on. */
export async function sealBytes(key: CryptoKey, plain: Uint8Array<ArrayBuffer>, context: string): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(IV))
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(context) }, key, plain))
  const out = new Uint8Array(IV + body.length)
  out.set(iv)
  out.set(body, IV)
  return out
}

export async function openBytes(key: CryptoKey, sealed: Uint8Array<ArrayBuffer>, context: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: sealed.slice(0, IV), additionalData: te.encode(context) }, key, sealed.slice(IV),
  ))
}

/** The same as text. */
export const seal = async (key: CryptoKey, value: unknown, context: string): Promise<string> =>
  toBase64(await sealBytes(key, te.encode(JSON.stringify(value)), context))
export const open = async (key: CryptoKey, sealed: string, context: string): Promise<unknown> =>
  JSON.parse(td.decode(await openBytes(key, fromBase64(sealed), context)))
