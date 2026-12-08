import { randomBytes } from 'node:crypto'

export const labRoom = 'sideby-lab'
export const inviteCode = /^[a-f0-9]{32}$/

export function createRooms(service, idleSeconds = 600) {
  if (!Number.isInteger(idleSeconds) || idleSeconds < 1) throw Error('Invalid room timeout')
  const timeout = { emptyTimeout: idleSeconds, departureTimeout: idleSeconds }

  return {
    async create(title) {
      const code = randomBytes(16).toString('hex')
      await service.createRoom({ name: code, metadata: JSON.stringify({ title }), ...timeout })
      return { code, title }
    },
    async get(code) {
      if (!inviteCode.test(code)) return null
      const rooms = await service.listRooms([code])
      const match = rooms.find(room => room.name === code)
      if (!match) return null
      try {
        const { title } = JSON.parse(match.metadata)
        return typeof title === 'string' && title ? { code, title } : null
      } catch {
        return null
      }
    },
    async ensureLab() {
      await service.createRoom({ name: labRoom, ...timeout })
    },
  }
}
