/** A throwaway MQTT broker on localhost, standing in for the public ones. */
import { createServer } from 'node:http'
import { Aedes } from 'aedes'
import { WebSocketServer, createWebSocketStream } from 'ws'

export async function startBroker(port) {
  const aedes = await Aedes.createBroker()
  const server = createServer()
  const wss = new WebSocketServer({ server, handleProtocols: () => 'mqtt' })
  wss.on('connection', (ws, req) => aedes.handle(createWebSocketStream(ws), req))
  await new Promise((r) => server.listen(port, '127.0.0.1', r))
  return {
    /** Every message the broker has carried, as an eavesdropper would see it, and how many bytes it was. */
    onMessage: (cb) => aedes.on('publish', (p, client) => client && cb(p.topic, p.payload.toString(), p.payload.length)),
    stop: async () => {
      wss.clients.forEach((c) => c.terminate())
      await new Promise((r) => server.close(r))
      await new Promise((r) => aedes.close(r))
    },
  }
}
