import { buildAttendanceSummary, serializeAttendanceSummaryRows } from './attendanceSummary.js'

/**
 * A saved monthly snapshot does not change when HR adds an employee later.
 * Show missing directory profiles as empty rows without inventing punch logs
 * or modifying the saved snapshot until the user chooses "Tổng hợp lại".
 */
export const appendMissingDirectoryEmployees = (snapshotRows = [], employeeData, month) => {
  const rows = Array.isArray(snapshotRows) ? snapshotRows : []
  const existingIds = new Set(rows.map(row => String(row.employeeId)))
  const directory = Array.isArray(employeeData)
    ? employeeData
    : Object.entries(employeeData || {}).map(([id, employee]) => ({ ...employee, id }))
  const missing = directory.filter(employee =>
    employee?.id != null && !existingIds.has(String(employee.id))
  )
  if (!missing.length) return { rows, added: 0 }

  const emptyRows = serializeAttendanceSummaryRows(buildAttendanceSummary({
    attendanceLogs: [],
    employees: missing,
    month
  }))
  return { rows: [...rows, ...emptyRows], added: emptyRows.length }
}
