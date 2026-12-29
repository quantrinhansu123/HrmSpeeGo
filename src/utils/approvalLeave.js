import { normalizeString } from './helpers'
import { listRequestLeaveDates } from './approvalPolicy.js'
import { isValidLeaveDate } from './leaveDays.js'

export const isLeaveRequest = (request = {}) => Boolean(
  request.templateId === 'leave' || request.templateBaseId === 'leave' ||
  request.attendanceSync === 'paid-leave' || request.attendanceSync === 'unpaid-leave' ||
  request.leaveStartDate || request.leaveDate ||
  normalizeString(request.templateType || '').includes('nghi phep')
)

export const leaveRequestId = value => String(value || '').replace(/^approvalRequests::/, '')

export const listCalendarLeaveDates = (request) => {
  if (request.status !== 'approved' || !isLeaveRequest(request)) return []
  if (request.leaveStartDate || request.leaveDate) return listRequestLeaveDates(request)
  if (!/^DX-/i.test(request.code || '')) return []

  // Older OMS imports kept the structured dates as labels in the request body.
  const content = String(request.content || '').normalize('NFC')
  const start = content.match(/Từ ngày:\s*(\d{4}-\d{2}-\d{2})\b/i)?.[1]
  const end = content.match(/Đến ngày:\s*(\d{4}-\d{2}-\d{2})\b/i)?.[1]
  if (!isValidLeaveDate(start) || !isValidLeaveDate(end)) return []
  return listRequestLeaveDates({ leaveStartDate: start, leaveEndDate: end })
}

// Records whose source request was deleted remain accessible alongside manual entries.
export const leaveDaysOutsideRequests = (records, requests) => {
  const ids = new Set(requests.map(request => leaveRequestId(request.id)))
  return records.filter(record => !ids.has(leaveRequestId(record.approval_request_id)))
}
