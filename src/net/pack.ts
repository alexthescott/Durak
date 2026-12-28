/**
 * Makes messages small. Most of what they say is the same every time, so that is agreed on beforehand, and the rest is
 * compressed. A move used to take five times as many bytes.
 */

/**
 * What appears in nearly every message, each shortened to one character. JSON never contains these characters
 * as they are, whatever people call themselves. Only ever add to the end: people may still have an older page open.
 */
const COMMON = [
  '{"t":"state","view":{"rev":', ',"theme":"', '","deck":"', '","members":[{"id":"', '"},{"id":"', '","name":"', '","host":', ',"online":true', ',"bot":true',
  ',"bot":false', ',"losses":', '}],"game":{"trumpCard":"', '","deck":', ',"discard":', ',"players":[{"id":"', '","cards":', ',"done":false},{"id":"',
  ',"done":true},{"id":"', '}],"bout":', ',"attacker":"', '","defender":"', '","table":[{"attack":"', '"},{"attack":"', '","by":"', '","defence":"',
  '],"finished":[', '],"last":{"kind":"', '","opener":"', '","cards":["', '","hand":["', '"]}},"acked":',
] as const
const CODES = new Map<string, string>(COMMON.map((text, i) => [text, String.fromCharCode(i + 1)]))
const escaped = COMMON.map((text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'))
const ANY = new RegExp(escaped.sort((a, b) => b.length - a.length).join('|'), 'g')

export const shorten = (json: string): string => json.replace(ANY, (text) => CODES.get(text)!)
export const lengthen = (short: string): string => short.replace(/[\x01-\x1f]/g, (code) => COMMON[code.charCodeAt(0) - 1] ?? code)

const run = async (bytes: Uint8Array<ArrayBuffer>, how: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(how)).arrayBuffer())

const te = new TextEncoder()
const td = new TextDecoder()
/** The first byte says which of these it is. The next two say how long, low one first, because what follows is padded. */
const PLAIN = 0
const DEFLATED = 1
const HEAD = 3
/** How long a message is can be seen without opening it, and would otherwise say a little about the cards in it. */
const BLOCK = 64

/** Older browsers can't compress like this, so they stay with messages as text. */
export const CAN_PACK = (() => {
  try {
    return Boolean(new CompressionStream('deflate-raw') && new DecompressionStream('deflate-raw'))
  } catch {
    return false
  }
})()

export async function pack(value: unknown): Promise<Uint8Array<ArrayBuffer>> {
  const plain = te.encode(shorten(JSON.stringify(value)))
  const small = plain.length > BLOCK ? await run(plain, new CompressionStream('deflate-raw')) : plain
  // A whole room, notices and all, takes a tenth of this.
  if (small.length > 0xffff) throw new Error('Too long to pack')
  const out = new Uint8Array(Math.ceil((small.length + HEAD) / BLOCK) * BLOCK)
  out.set([small === plain ? PLAIN : DEFLATED, small.length & 255, small.length >> 8])
  out.set(small, HEAD)
  return out
}

export async function unpack(bytes: Uint8Array<ArrayBuffer>): Promise<unknown> {
  const rest = bytes.slice(HEAD, HEAD + bytes[1]! + (bytes[2]! << 8))
  return JSON.parse(lengthen(td.decode(bytes[0] === DEFLATED ? await run(rest, new DecompressionStream('deflate-raw')) : rest)))
}
