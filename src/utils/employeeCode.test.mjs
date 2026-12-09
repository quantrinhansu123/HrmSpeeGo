import assert from 'node:assert/strict'
import test from 'node:test'
import {
  findEmployeeCodeConflict,
  normalizeEmployeeCodeKey,
  suggestAvailableEmployeeCode
} from './employeeCode.js'

const resigned = { id: 'old', employeeId: 'NV001', ho_va_ten: 'Nguyễn Văn A', trang_thai: 'Nghỉ việc' }
const active = { id: 'current', employeeId: 'NV002', ho_va_ten: 'Trần Văn B' }
const directory = [resigned, active]

test('code keys ignore case, spaces and separators like attendance matching', () => {
  assert.equal(normalizeEmployeeCodeKey('NV-001'), 'nv001')
  assert.equal(normalizeEmployeeCodeKey(' nv 001 '), 'nv001')
  assert.equal(normalizeEmployeeCodeKey('NV001'), normalizeEmployeeCodeKey('nv001'))
  assert.notEqual(normalizeEmployeeCodeKey('NV001'), normalizeEmployeeCodeKey('NV002'))
})

test('a resigned employee still owns their code', () => {
  assert.equal(findEmployeeCodeConflict('NV001', directory), resigned)
  assert.equal(findEmployeeCodeConflict('nv-001', directory), resigned)
  assert.equal(findEmployeeCodeConflict('NV003', directory), null)
  assert.equal(findEmployeeCodeConflict('', directory), null)
})

test('conflicts consider database fields and username, and exclude the employee being edited', () => {
  const rows = [
    { id: 'db', employee_id: 'NV010', username: 'someone', name: 'Lê C' },
    { id: 'self', employeeId: 'NV011', username: 'NV011', ho_va_ten: 'Phạm D' }
  ]
  assert.equal(findEmployeeCodeConflict('nv010', rows).id, 'db')
  assert.equal(findEmployeeCodeConflict('NV011', rows, { excludeEmployeeId: 'self' }), null)
  assert.equal(findEmployeeCodeConflict('NV011', rows).id, 'self')
})

test('suggestion increments the trailing number while preserving format', () => {
  assert.equal(suggestAvailableEmployeeCode('NV001', directory), 'NV003')
  assert.equal(suggestAvailableEmployeeCode('NV009', [{ id: 'x', employeeId: 'NV009' }]), 'NV010')
  assert.equal(suggestAvailableEmployeeCode('NV-009', [{ id: 'x', employeeId: 'NV009' }]), 'NV-010')
  assert.equal(suggestAvailableEmployeeCode('nv001', directory), 'nv003')
  assert.equal(suggestAvailableEmployeeCode('001', [{ id: 'x', employeeId: '001' }]), '002')
})

test('suggestion appends a number when the code has no trailing digits or is empty', () => {
  assert.equal(suggestAvailableEmployeeCode('NV', [{ id: 'x', employeeId: 'NV' }]), 'NV1')
  assert.equal(suggestAvailableEmployeeCode('NV', [
    { id: 'x', employeeId: 'NV' },
    { id: 'y', employeeId: 'NV1' }
  ]), 'NV2')
  assert.equal(suggestAvailableEmployeeCode('', directory), 'NV1')
  assert.equal(suggestAvailableEmployeeCode('', [{ id: 'x', employeeId: 'NV1' }]), 'NV2')
})

test('an unused code is kept, and forceDifferent always moves to another code', () => {
  assert.equal(suggestAvailableEmployeeCode('NV099', directory), 'NV099')
  assert.equal(suggestAvailableEmployeeCode('NV099', directory, { forceDifferent: true }), 'NV100')
})

test('editing an employee does not suggest changing their own code', () => {
  assert.equal(
    suggestAvailableEmployeeCode('NV001', directory, { excludeEmployeeId: 'old' }),
    'NV001'
  )
})
