import assert from 'node:assert/strict'
import test from 'node:test'
import { appendMissingDirectoryEmployees } from './attendanceSnapshotDirectory.js'

test('a new employee appears in an old snapshot without inventing punch data', () => {
  const saved = [{ employeeId: 'existing', employeeName: 'Nhân viên cũ', workdays: 12, days: { '2026-11-01': { workdays: 1 } } }]
  const directory = {
    existing: { id: 'existing', ho_va_ten: 'Nhân viên cũ' },
    new: { id: 'new', ho_va_ten: 'Nhân viên mới', employeeId: 'NV002', ca_lam_viec: 'Ca ngày' }
  }
  const merged = appendMissingDirectoryEmployees(saved, directory, '2026-11')
  assert.equal(merged.added, 1)
  assert.equal(merged.rows.length, 2)
  assert.strictEqual(merged.rows[0], saved[0])
  assert.equal(merged.rows[1].employeeId, 'new')
  assert.equal(merged.rows[1].employeeCode, 'NV002')
  assert.equal(merged.rows[1].workdays, 0)
  assert.deepEqual(merged.rows[1].days, {})
  assert.equal(saved.length, 1)
  assert.equal(appendMissingDirectoryEmployees(merged.rows, directory, '2026-11').added, 0)
})
