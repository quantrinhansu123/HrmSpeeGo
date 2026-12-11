// Mã nhân viên là khóa dùng để khớp chấm công, nên phải duy nhất trên toàn
// hệ thống kể cả khi chỉ khác hoa/thường, dấu cách hay dấu gạch ngang
// (VD: NV001, nv001, NV-001 đều là một mã). Hồ sơ đã nghỉ việc vẫn giữ mã
// của mình để lịch sử chấm công cũ không bị ghi sang người mới.

export const normalizeEmployeeCodeKey = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '')

export const getEmployeeCodeValues = (employee) => {
  if (!employee || typeof employee !== 'object') return []
  return [
    employee.employeeId,
    employee.employee_id,
    employee.username,
    employee.code,
    employee.ma_nhan_vien,
    employee.ma_nv
  ]
    .map(value => String(value ?? '').trim())
    .filter(Boolean)
}

export const addDuplicateEmployeeCodeSuffixes = (employees = []) => {
  const groups = new Map()
  for (const employee of employees || []) {
    const code = getEmployeeCodeValues(employee)[0]
    const key = normalizeEmployeeCodeKey(code)
    if (!key) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(employee)
  }

  const suffixById = new Map()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    group.forEach((employee, index) => {
      if (index < 3) suffixById.set(String(employee.id), `N0${index + 1}`)
      else suffixById.set(String(employee.id), `N${String(index + 1).padStart(2, '0')}`)
    })
  }

  return (employees || []).map(employee => {
    const suffix = suffixById.get(String(employee?.id))
    const code = getEmployeeCodeValues(employee)[0]
    return suffix && code ? { ...employee, employeeId: `${code}${suffix}` } : employee
  })
}

export const getNextFormerEmployeeCode = (code, employees = [], { excludeEmployeeId = '' } = {}) => {
  const baseCode = String(code ?? '').trim().replace(/N\d+$/i, '')
  const baseKey = normalizeEmployeeCodeKey(baseCode)
  if (!baseKey) return String(code ?? '').trim()
  let highest = 0
  for (const employee of employees || []) {
    if (!employee || sameId(employee.id, excludeEmployeeId)) continue
    const value = getEmployeeCodeValues(employee)[0]
    const match = String(value || '').trim().match(/^(.*?)(?:N(\d+))?$/i)
    if (!match || normalizeEmployeeCodeKey(match[1]) !== baseKey || !match[2]) continue
    highest = Math.max(highest, Number(match[2]) || 0)
  }
  return `${baseCode}N${String(highest + 1).padStart(2, '0')}`
}

const sameId = (left, right) => String(left ?? '') !== '' && String(left ?? '') === String(right ?? '')

export const buildTakenEmployeeCodeKeys = (employees = [], { excludeEmployeeId = '' } = {}) => {
  const taken = new Set()
  for (const employee of employees || []) {
    if (!employee || sameId(employee.id, excludeEmployeeId)) continue
    getEmployeeCodeValues(employee).forEach(value => {
      const key = normalizeEmployeeCodeKey(value)
      if (key) taken.add(key)
    })
  }
  return taken
}

/** Hồ sơ (bất kỳ trạng thái nào, kể cả đã nghỉ việc) đang dùng mã này, hoặc null. */
export const findEmployeeCodeConflict = (code, employees = [], { excludeEmployeeId = '' } = {}) => {
  const key = normalizeEmployeeCodeKey(code)
  if (!key) return null
  return (employees || []).find(employee =>
    employee &&
    !sameId(employee.id, excludeEmployeeId) &&
    getEmployeeCodeValues(employee).some(value => normalizeEmployeeCodeKey(value) === key)
  ) || null
}

/**
 * Mã thay thế gần nhất còn trống: giữ tiền tố và độ dài phần số của mã mong
 * muốn rồi tăng phần số lên (NV001 -> NV002, NV-009 -> NV-010). Mã không có
 * số cuối thì thêm số tăng dần (NV -> NV1, NV2...). `forceDifferent` dùng
 * khi mã mong muốn chắc chắn đã bị chiếm nhưng chưa có trong danh sách cục bộ.
 */
export const suggestAvailableEmployeeCode = (
  code,
  employees = [],
  { excludeEmployeeId = '', forceDifferent = false } = {}
) => {
  const taken = buildTakenEmployeeCodeKeys(employees, { excludeEmployeeId })
  const desired = String(code ?? '').trim()
  const desiredKey = normalizeEmployeeCodeKey(desired)
  const trailing = desired.match(/^(.*?)(\d+)$/)

  let prefix
  let width = 0
  let currentNumber = 0
  if (!desired) {
    prefix = 'NV'
  } else if (trailing) {
    prefix = trailing[1]
    width = trailing[2].length
    currentNumber = parseInt(trailing[2], 10)
  } else {
    prefix = desired
  }

  const formatCandidate = (number) =>
    width > 0 ? `${prefix}${String(number).padStart(width, '0')}` : `${prefix}${number}`

  let candidate = desired || formatCandidate(1)
  if (!desired) currentNumber = 1
  while (
    taken.has(normalizeEmployeeCodeKey(candidate)) ||
    (forceDifferent && desiredKey && normalizeEmployeeCodeKey(candidate) === desiredKey)
  ) {
    currentNumber += 1
    candidate = formatCandidate(currentNumber)
  }
  return candidate
}
