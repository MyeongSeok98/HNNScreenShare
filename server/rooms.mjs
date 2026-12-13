import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { TrackSource } from 'livekit-server-sdk'

export const labRoom = 'sideby-lab'
export const inviteCode = /^[a-f0-9]{32}$/

const derive = promisify(scrypt)
const parse = room => {
  if (!inviteCode.test(room.name)) return null
  try {
    const { title, id, access } = JSON.parse(room.metadata)
    if (typeof title !== 'string' || !title) return null
    return { code: room.name, title, id: typeof id === 'string' && inviteCode.test(id) ? id : undefined, access }
  } catch { return null }
}
const info = ({code, title, id}) => id ? { code, title, id } : { code, title }

export function createRooms(service, idleSeconds = 600, secret) {
  if (!Number.isInteger(idleSeconds) || idleSeconds < 1) throw Error('Invalid room timeout')
  const timeout = { emptyTimeout: idleSeconds, departureTimeout: idleSeconds }
  const key = createHmac('sha256',secret).update('hnnshare-room-access-v1').digest()
  let snapshot

  // LiveKit room metadata is visible to participants. Seal the verifier with
  // the backend key and bind it to this room before storing it there.
  async function seal(code, id, password) {
    const nonce = randomBytes(12), salt = randomBytes(16)
    const hash = await derive(password,salt,32)
    const cipher = createCipheriv('aes-256-gcm',key,nonce)
    cipher.setAAD(Buffer.from(code+id))
    const encoded = Buffer.concat([cipher.update(Buffer.concat([salt,hash])),cipher.final()])
    return Buffer.concat([nonce,cipher.getAuthTag(),encoded]).toString('base64url')
  }

  async function permits(room, password) {
    const data = Buffer.from(typeof room.access === 'string' ? room.access : '', 'base64url')
    if (data.length !== 76) return false
    let verifier
    try {
      const decipher = createDecipheriv('aes-256-gcm',key,data.subarray(0,12))
      decipher.setAAD(Buffer.from(room.code+room.id))
      decipher.setAuthTag(data.subarray(12,28))
      verifier = Buffer.concat([decipher.update(data.subarray(28)),decipher.final()])
    } catch { return false }
    const hash = await derive(password,verifier.subarray(0,16),32)
    return timingSafeEqual(hash,verifier.subarray(16))
  }

  async function directory() {
    if (snapshot && snapshot.until > Date.now()) return snapshot.result
    const result = service.listRooms().then(rooms => rooms.flatMap(room => {
      const details = parse(room)
      return details?.id ? [{ room, details }] : []
    }))
    snapshot = { until:Date.now()+1500,result }
    return result
  }

  return {
    async create(title,password) {
      const code = randomBytes(16).toString('hex'), id = randomBytes(16).toString('hex')
      const access = await seal(code,id,password)
      await service.createRoom({ name:code, metadata:JSON.stringify({ title,id,access }), ...timeout })
      snapshot = undefined
      return { code,title,id }
    },
    async get(code) {
      if (!inviteCode.test(code)) return null
      const rooms = await service.listRooms([code])
      const current = rooms.find(room => room.name === code)
      const match = current && parse(current)
      return match ? info(match) : null
    },
    async list() {
      const rooms = await directory()
      const listing = await Promise.all(rooms.map(async ({ room, details }) => {
        try {
          const people = await service.listParticipants(room.name)
          return { id:details.id,title:details.title,people:people.length,
            live:people.filter(peer=>peer.tracks.some(track=>track.source===TrackSource.SCREEN_SHARE&&!track.muted)).length }
        } catch (error) {
          if (error.status === 404) return null
          throw error
        }
      }))
      return listing.filter(Boolean)
    },
    async enter(id,password) {
      if (!inviteCode.test(id)) return { status:404 }
      const dirs = await directory()
      const cached = dirs.find(({details})=>details.id===id)
      if (!cached) return { status:404 }
      const current = (await service.listRooms([cached.details.code])).find(room=>room.name===cached.details.code)
      const room = current && parse(current)
      if (!room || room.id !== id) return { status:404 }
      return await permits(room,password) ? { room:info(room) } : { status:403 }
    },
    async ensureLab() {
      await service.createRoom({ name: labRoom, ...timeout })
    },
  }
}
