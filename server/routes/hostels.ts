import { Router } from 'express'
import { describeLayout, roomExists } from '../../shared/allocation.ts'
import type { Gender, NewHostel } from '../../shared/types.ts'
import { currentUser } from '../auth.ts'
import { loadAppData } from '../data.ts'
import { db, logAction } from '../db.ts'
import { HttpError, gender, idParam, optionalText, text, wholeNumber } from '../validate.ts'

// Admin: hostel setup
export const hostelsRouter = Router()

async function findHostel(id: unknown) {
  const hostel = await db.get<{ id: number; name: string; gender: Gender }>('SELECT id, name, gender FROM hostels WHERE id = ?', idParam(id))
  if (!hostel) throw new HttpError(404, 'Hostel not found.')
  return hostel
}

// Exception halls: [[rooms on floor 1, floor 2, ...] for Wing A, [...] for Wing B, ...]
function readLayout(value: unknown): number[][] | null {
  if (value === undefined || value === null) return null
  if (!Array.isArray(value) || value.length < 1 || value.length > 26) throw new HttpError(400, 'The hall must have 1 to 26 wings.')
  return value.map((floors, w) => {
    const wing = String.fromCharCode(65 + w)
    if (!Array.isArray(floors) || floors.length < 1 || floors.length > 20) throw new HttpError(400, `Wing ${wing} must have 1 to 20 floors.`)
    return floors.map((rooms, f) => wholeNumber(rooms, `Rooms on Wing ${wing} floor ${f + 1}`, 1, 99))
  })
}

function readHostel(body: Record<string, unknown> = {}): NewHostel {
  const base = {
    name: text(body.name, 'Hostel name', 60),
    gender: gender(body.gender),
    capacityPerRoom: wholeNumber(body.capacityPerRoom, 'Capacity per room', 1, 20),
  }
  const layout = readLayout(body.layout)
  if (layout) {
    const all = layout.flat()
    const uniform = layout.every((floors) => floors.length === layout[0].length) && all.every((n) => n === all[0])
    // wings / floors / roomsPerFloor hold the largest values so the summary columns stay meaningful
    return {
      ...base,
      wings: layout.length,
      floors: Math.max(...layout.map((floors) => floors.length)),
      roomsPerFloor: Math.max(...all),
      layout: uniform ? null : layout, // same everywhere = a normal hall
    }
  }
  return {
    ...base,
    wings: wholeNumber(body.wings, 'Number of wings', 1, 26),
    floors: wholeNumber(body.floors, 'Floors per wing', 1, 20),
    roomsPerFloor: wholeNumber(body.roomsPerFloor, 'Rooms per floor', 1, 99),
    layout: null,
  }
}

async function checkNameIsFree(name: string, exceptId = 0) {
  if (await db.get('SELECT 1 FROM hostels WHERE name = ? COLLATE NOCASE AND id != ?', name, exceptId)) {
    throw new HttpError(400, 'A hostel with this name already exists.')
  }
}

const describe = (h: NewHostel) =>
  h.layout
    ? `${h.name} (${h.gender}): ${describeLayout(h.layout)}, ${h.capacityPerRoom} per room`
    : `${h.name} (${h.gender}): ${h.wings} wings × ${h.floors} floors × ${h.roomsPerFloor} rooms, ${h.capacityPerRoom} per room`

// POST /api/hostels
hostelsRouter.post('/', async (req, res) => {
  const hostel = readHostel(req.body)
  await checkNameIsFree(hostel.name)
  await db.transaction(async (tx) => {
    await tx.run(
      'INSERT INTO hostels (name, gender, wings, floors, rooms_per_floor, capacity_per_room, layout) VALUES (?, ?, ?, ?, ?, ?, ?)',
      hostel.name,
      hostel.gender,
      hostel.wings,
      hostel.floors,
      hostel.roomsPerFloor,
      hostel.capacityPerRoom,
      hostel.layout ? JSON.stringify(hostel.layout) : null,
    )
    await logAction(tx, currentUser(res), 'Added Hostel', describe(hostel))
  })
  res.status(201).json({ ok: true })
})

// PUT /api/hostels/:id  — "Edit Configuration". Rooms already given out must still fit.
hostelsRouter.put('/:id', async (req, res) => {
  const current = await findHostel(req.params.id)
  const hostel = readHostel(req.body)
  await checkNameIsFree(hostel.name, current.id)

  const data = await loadAppData(db, false)
  const allocated = data.countries.flatMap((c) => c.groups.filter((g) => g.allocatedHostelId === current.id).map((g) => ({ ...g, country: c.name })))
  if (allocated.length) {
    if (hostel.gender !== current.gender) throw new HttpError(400, `${current.name} has allocated rooms, so its gender can't change.`)
    for (const group of allocated) {
      for (const room of group.rooms) {
        if (!roomExists(hostel, room)) {
          throw new HttpError(400, `Room ${room} is allocated to ${group.country}, so the hall can't be made that small.`)
        }
      }
      const perRoom = Math.max(1, Math.min(data.rules.capacity, hostel.capacityPerRoom))
      if (Math.ceil(group.count / perRoom) > group.rooms.length) {
        throw new HttpError(400, `${group.country}'s rooms would hold too many people at ${hostel.capacityPerRoom} per room.`)
      }
    }
  }

  await db.transaction(async (tx) => {
    await tx.run(
      'UPDATE hostels SET name = ?, gender = ?, wings = ?, floors = ?, rooms_per_floor = ?, capacity_per_room = ?, layout = ? WHERE id = ?',
      hostel.name,
      hostel.gender,
      hostel.wings,
      hostel.floors,
      hostel.roomsPerFloor,
      hostel.capacityPerRoom,
      hostel.layout ? JSON.stringify(hostel.layout) : null,
      current.id,
    )
    // groups of the other gender can no longer use this hall
    await tx.run('UPDATE delegate_groups SET hostel_id = NULL WHERE hostel_id = ? AND gender != ?', current.id, hostel.gender)
    await logAction(tx, currentUser(res), 'Edited Hostel', describe(hostel))
  })
  res.json({ ok: true })
})

// PATCH /api/hostels/:id/block  { reason }  — hidden from volunteers until unblocked
hostelsRouter.patch('/:id/block', async (req, res) => {
  const hostel = await findHostel(req.params.id)
  const reason = optionalText(req.body?.reason, 120)
  await db.transaction(async (tx) => {
    await tx.run('UPDATE hostels SET blocked = 1, block_reason = ? WHERE id = ?', reason, hostel.id)
    await logAction(tx, currentUser(res), 'Blocked Hall', reason ? `${hostel.name} — ${reason}` : hostel.name)
  })
  res.json({ ok: true })
})

// PATCH /api/hostels/:id/unblock
hostelsRouter.patch('/:id/unblock', async (req, res) => {
  const hostel = await findHostel(req.params.id)
  await db.transaction(async (tx) => {
    await tx.run("UPDATE hostels SET blocked = 0, block_reason = '' WHERE id = ?", hostel.id)
    await logAction(tx, currentUser(res), 'Unblocked Hall', hostel.name)
  })
  res.json({ ok: true })
})

// DELETE /api/hostels/:id  — only if no rooms are allocated in it
hostelsRouter.delete('/:id', async (req, res) => {
  const hostel = await findHostel(req.params.id)
  if (await db.get('SELECT 1 FROM room_allocations WHERE hostel_id = ?', hostel.id)) {
    throw new HttpError(400, `${hostel.name} has allocated rooms, so it can't be deleted. Block it instead.`)
  }
  await db.transaction(async (tx) => {
    await tx.run('UPDATE delegate_groups SET hostel_id = NULL WHERE hostel_id = ?', hostel.id) // groups that picked it go back to "no hall"
    await tx.run('DELETE FROM hostels WHERE id = ?', hostel.id)
    await logAction(tx, currentUser(res), 'Deleted Hostel', hostel.name)
  })
  res.json({ ok: true })
})
