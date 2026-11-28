import { useState } from 'react'
import { hallLayout, wingLetter } from '../../shared/allocation.ts'
import type { Gender, Hostel, NewHostel } from '../../shared/types.ts'
import { cx, lightInput } from '../ui.ts'
import FormModal, { Field } from './FormModal.tsx'

interface HostelModalProps {
  hostel?: Hostel // given = "Edit Configuration", missing = "Add New Hostel"
  defaultCapacity: number
  onClose: () => void
  onSave: (hostel: NewHostel) => Promise<string> // returns an error message, or ''
  onDelete?: () => void
}

const toNumber = (value: string) => (value === '' ? 0 : Number(value))
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Number.isFinite(n) ? Math.round(n) : min))
const smallInput =
  'h-[34px] w-[64px] rounded-lg border border-[#cbd5e1] bg-white px-2 text-center font-inter text-[13px] text-[#334155] outline-none focus:border-[#2563eb] focus:ring-[3px] focus:ring-[#2563eb]/15'

export default function HostelModal({ hostel, defaultCapacity, onClose, onSave, onDelete }: HostelModalProps) {
  const [error, setError] = useState('')
  const [wings, setWings] = useState(hostel ? String(hostel.wings) : '')
  const [floors, setFloors] = useState(hostel ? String(hostel.floors) : '')
  const [roomsPerFloor, setRoomsPerFloor] = useState(hostel ? String(hostel.roomsPerFloor) : '')
  // Exception hall: each wing has its own number of floors, each floor its own number of rooms
  const [custom, setCustom] = useState(Boolean(hostel?.layout))
  const [layout, setLayout] = useState<number[][]>(() => (hostel ? hallLayout(hostel) : []))

  const defaultFloors = clamp(toNumber(floors) || 1, 1, 20)
  const defaultRooms = clamp(toNumber(roomsPerFloor) || 1, 1, 99)

  // Keep one entry per wing; new wings start with the default floors and rooms
  function resizeWings(count: number, current = layout) {
    const n = clamp(count, 1, 26)
    return Array.from({ length: n }, (_, w) => current[w] ?? Array.from({ length: defaultFloors }, () => defaultRooms))
  }

  function changeWings(value: string) {
    setWings(value)
    if (custom && toNumber(value) >= 1) setLayout(resizeWings(toNumber(value)))
  }

  function toggleCustom(on: boolean) {
    setCustom(on)
    if (on) setLayout(resizeWings(toNumber(wings) || 1, layout.length ? layout : []))
  }

  function setWingFloors(w: number, count: number) {
    const n = clamp(count, 1, 20)
    setLayout(layout.map((f, i) => (i === w ? Array.from({ length: n }, (_, k) => f[k] ?? f[f.length - 1] ?? defaultRooms) : f)))
  }

  function setRooms(w: number, f: number, count: number) {
    setLayout(layout.map((floorsOfWing, i) => (i === w ? floorsOfWing.map((r, k) => (k === f ? count : r)) : floorsOfWing)))
  }

  // Same rooms on every floor of one wing
  function fillWing(w: number) {
    setLayout(layout.map((f, i) => (i === w ? f.map(() => f[0]) : f)))
  }

  async function handleSubmit(form: FormData) {
    const name = String(form.get('name') ?? '').trim()
    const capacityPerRoom = Number(form.get('capacityPerRoom'))
    if (!name) return setError('Enter the hostel name.')
    const valid = (n: number, max: number) => Number.isInteger(n) && n >= 1 && n <= max

    let values: NewHostel
    if (custom) {
      if (!layout.length) return setError('Enter the number of wings.')
      for (const [w, f] of layout.entries()) {
        if (!valid(f.length, 20)) return setError(`Wing ${wingLetter(w)} must have 1 to 20 floors.`)
        const bad = f.findIndex((r) => !valid(r, 99))
        if (bad >= 0) return setError(`Wing ${wingLetter(w)} floor ${bad + 1} needs 1 to 99 rooms.`)
      }
      const all = layout.flat()
      values = {
        name,
        gender: String(form.get('gender')) as Gender,
        wings: layout.length,
        floors: Math.max(...layout.map((f) => f.length)),
        roomsPerFloor: Math.max(...all),
        capacityPerRoom,
        layout,
      }
    } else {
      values = {
        name,
        gender: String(form.get('gender')) as Gender,
        wings: toNumber(wings),
        floors: toNumber(floors),
        roomsPerFloor: toNumber(roomsPerFloor),
        capacityPerRoom,
        layout: null,
      }
      if ([values.wings, values.floors, values.roomsPerFloor].some((n) => !Number.isInteger(n) || n < 1)) {
        return setError('Numbers must be whole numbers of at least 1.')
      }
    }
    if (!valid(capacityPerRoom, 20)) return setError('Capacity per room must be a whole number from 1 to 20.')
    setError(await onSave(values))
  }

  const totalRooms = layout.flat().reduce((sum, n) => sum + (n || 0), 0)

  return (
    <FormModal
      variant="glass"
      title={hostel ? `Edit ${hostel.name}` : 'Add New Hostel'}
      error={error}
      submitLabel={hostel ? 'Save Changes' : 'Create Hostel'}
      onClose={onClose}
      onSubmit={handleSubmit}
      footer={
        onDelete && (
          <button type="button" onClick={onDelete} className="font-inter text-[13px] font-semibold text-red-300 underline hover:text-red-200">
            Delete this hostel
          </button>
        )
      }
    >
      <Field label="Hostel Name">
        <input name="name" required defaultValue={hostel?.name} placeholder="e.g. Paul Hall" className={lightInput} />
      </Field>
      <Field label="Number of Wings">
        <input
          type="number"
          min="1"
          max="26"
          step="1"
          required
          value={wings}
          onChange={(e) => changeWings(e.target.value)}
          placeholder="e.g. 4 Wings (A, B, C, D)"
          className={lightInput}
        />
      </Field>
      <Field label="Gender Classification">
        <select name="gender" defaultValue={hostel?.gender ?? 'Male'} className={cx(lightInput, 'cursor-pointer')}>
          <option value="Male">Male Only</option>
          <option value="Female">Female Only</option>
        </select>
      </Field>
      <Field label="Capacity per Room">
        <input
          name="capacityPerRoom"
          type="number"
          min="1"
          max="20"
          step="1"
          required
          defaultValue={hostel?.capacityPerRoom ?? defaultCapacity}
          placeholder="e.g. 5 People / Room"
          className={lightInput}
        />
      </Field>

      {!custom && (
        <>
          <Field label="Floors per Wing">
            <input
              type="number"
              min="1"
              max="20"
              step="1"
              required
              value={floors}
              onChange={(e) => setFloors(e.target.value)}
              placeholder="e.g. 3 Floors"
              className={lightInput}
            />
          </Field>
          <Field label="Rooms per Floor">
            <input
              type="number"
              min="1"
              max="99"
              step="1"
              required
              value={roomsPerFloor}
              onChange={(e) => setRoomsPerFloor(e.target.value)}
              placeholder="e.g. 20 Rooms"
              className={lightInput}
            />
          </Field>
        </>
      )}

      <div className="col-span-full flex flex-col gap-4 font-inter text-slate-100">
        <label className="flex w-fit cursor-pointer items-center gap-3 text-[15px] font-semibold">
          <input type="checkbox" checked={custom} onChange={(e) => toggleCustom(e.target.checked)} className="size-4 cursor-pointer accent-[#2563eb]" />
          Exception hall: wings have different floors / floors have different rooms
        </label>

        {custom && (
          <div className="flex flex-col gap-3 rounded-xl border border-white/20 bg-black/20 p-4">
            <p className="text-[13px] text-slate-300">
              Set the floors for each wing, then the rooms on each floor. Total: <b className="text-white">{totalRooms} rooms</b>
            </p>
            {layout.map((floorRooms, w) => (
              <div key={w} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/10 pt-3 first:border-0 first:pt-0">
                <span className="w-[70px] text-[15px] font-bold">Wing {wingLetter(w)}</span>
                <label className="flex items-center gap-2 text-[13px] font-semibold">
                  Floors
                  <input
                    type="number"
                    min="1"
                    max="20"
                    step="1"
                    value={floorRooms.length}
                    onChange={(e) => setWingFloors(w, toNumber(e.target.value))}
                    className={smallInput}
                  />
                </label>
                <span className="text-[13px] text-slate-400">Rooms on floor:</span>
                {floorRooms.map((rooms, f) => (
                  <label key={f} className="flex items-center gap-1.5 text-[12px] text-slate-300">
                    {f + 1}
                    <input
                      type="number"
                      min="1"
                      max="99"
                      step="1"
                      value={rooms || ''}
                      onChange={(e) => setRooms(w, f, toNumber(e.target.value))}
                      aria-label={`Rooms on Wing ${wingLetter(w)} floor ${f + 1}`}
                      className={smallInput}
                    />
                  </label>
                ))}
                {floorRooms.length > 1 && (
                  <button type="button" onClick={() => fillWing(w)} className="text-[12px] font-semibold text-sky-300 underline hover:text-sky-200">
                    Copy floor 1 to all
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </FormModal>
  )
}
