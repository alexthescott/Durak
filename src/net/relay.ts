import type { MqttClient } from 'mqtt'

/** Only needed once there is a room, so it comes after everything else. */
export const loadRelay = () => import('mqtt')

/** Carries opaque messages between browsers. Delivery may drop, repeat or reorder messages. */
export interface Relay {
  subscribe(topic: string, onMessage: (payload: string | Uint8Array) => void): void
  publish(topic: string, payload: string | Uint8Array): void
  connected(): boolean
  onStatus(listener: () => void): void
  close(): void
}

/**
 * A static site has no server of its own, so browsers meet on free public MQTT brokers. Every
 * message goes through all of them at once: one being down or slow doesn't interrupt a game.
 * To use your own broker, set VITE_BROKERS (comma separated) when building.
 */
const DEFAULT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
]
const BROKERS: string[] = import.meta.env.VITE_BROKERS?.split(',') ?? DEFAULT_BROKERS

export class MqttRelay implements Relay {
  private clients: MqttClient[] = []
  private closed = false
  private handlers = new Map<string, (payload: string | Uint8Array) => void>()
  private listeners: (() => void)[] = []

  constructor(urls: string[] = BROKERS) {
    void this.connect(urls)
  }

  private async connect(urls: string[]): Promise<void> {
    const { default: mqtt } = await loadRelay()
    if (this.closed) return
    this.clients = urls.map((url) => {
      const client = mqtt.connect(url, {
        clean: true,
        keepalive: 30,
        connectTimeout: 10_000,
        reconnectPeriod: 3_000,
        // Anything missed while offline is stale; the room protocol catches up by itself.
        queueQoSZero: false,
      })
      const notify = () => this.listeners.forEach((l) => l())
      client.on('connect', () => {
        for (const topic of this.handlers.keys()) client.subscribe(topic)
        notify()
      })
      client.on('close', notify)
      client.on('error', (err) => console.warn(`Relay ${url}: ${err.message}`))
      client.on('message', (topic, payload) => this.handlers.get(topic)?.(payload))
      return client
    })
  }

  subscribe(topic: string, onMessage: (payload: string | Uint8Array) => void): void {
    this.handlers.set(topic, onMessage)
    for (const c of this.clients) if (c.connected) c.subscribe(topic)
  }

  publish(topic: string, payload: string | Uint8Array): void {
    for (const c of this.clients) if (c.connected) c.publish(topic, payload as string)
  }

  connected(): boolean {
    return this.clients.some((c) => c.connected)
  }

  onStatus(listener: () => void): void {
    this.listeners.push(listener)
  }

  close(): void {
    this.closed = true
    this.listeners = []
    // Not forced, so a goodbye published just before this still goes out.
    for (const c of this.clients) c.end()
  }
}
