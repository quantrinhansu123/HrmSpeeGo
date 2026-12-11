import { useEffect, useState } from 'react'
import { supabase } from '../services/supabase'
import { fbGet, fbSet } from '../services/firebase'
import {
  asIdentityText,
  composeEmploymentFields,
  EMPLOYMENT_STAGE_OPTIONS,
  getEmployeeEmploymentStatus,
  getEmployeeStage,
  getEmployeeWorkState,
  mapAppToUser,
  runUsersMutationWithSchemaFallback,
  WORK_STATE_OPTIONS
} from '../utils/helpers'
import { employeeContractKey } from '../utils/employeeContracts'
import {
  findEmployeeCodeConflict,
  getNextFormerEmployeeCode,
  normalizeEmployeeCodeKey,
  suggestAvailableEmployeeCode
} from '../utils/employeeCode'
import { findServerEmployeeCodeConflict, loadEmployeeDirectory } from '../services/employeeDirectory'
import {
  DEFAULT_ATTENDANCE_SHIFT,
  getAttendanceShiftOptions,
  SALE_ATTENDANCE_SHIFT
} from '../utils/attendanceShift'

// Danh sách dự phòng khi chưa đọc được cài đặt ca; danh sách thật lấy từ
// "Cài đặt ca" để ca mới thêm luôn xuất hiện trong hồ sơ nhân sự.
const DEFAULT_EMPLOYEE_SHIFT_OPTIONS = [DEFAULT_ATTENDANCE_SHIFT, SALE_ATTENDANCE_SHIFT]

function normalizeFiles(files = []) {
  return (files || []).map((file, idx) => {
    if (typeof file === 'string') {
      return { name: `Giấy tờ ${idx + 1}`, url: file, attachments: [] }
    }
    const attachments = Array.isArray(file.attachments)
      ? file.attachments.filter(item => item?.data).map(item => ({
          name: item.name || 'Tệp đính kèm',
          data: item.data,
          type: item.type || ''
        }))
      : (file.data
          ? [{ name: file.fileName || file.name || 'Tệp đính kèm', data: file.data, type: file.type || '' }]
          : [])
    return {
      name: file.name || `Giấy tờ ${idx + 1}`,
      url: file.url || file.link || '',
      attachments
    }
  })
}

/** Dropdown chọn sẵn hoặc nhập giá trị mới */
function SelectOrCreateField({
  label,
  name,
  value,
  options = [],
  onChange,
  disabled = false,
  placeholder = 'Nhập giá trị mới...'
}) {
  const knownOptions = [...new Set(options.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'))
  const isKnownValue = !value || knownOptions.includes(value)
  const [customMode, setCustomMode] = useState(!isKnownValue && !!value)

  useEffect(() => {
    const known = !value || knownOptions.includes(value)
    setCustomMode(!known && !!value)
  }, [value, knownOptions.join('|')])

  const handleSelectChange = (e) => {
    const next = e.target.value
    if (next === '__new__') {
      setCustomMode(true)
      onChange({ target: { name, value: '' } })
      return
    }
    setCustomMode(false)
    onChange({ target: { name, value: next } })
  }

  if (disabled) {
    return (
      <div className="form-group">
        <label>{label}</label>
        <input type="text" name={name} value={value || ''} disabled />
      </div>
    )
  }

  return (
    <div className="form-group">
      <label>{label}</label>
      {!customMode ? (
        <select
          name={name}
          value={value || ''}
          onChange={handleSelectChange}
        >
          <option value="">-- Chọn {label.toLowerCase()} --</option>
          {knownOptions.map(opt => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
          <option value="__new__">+ Nhập mới...</option>
        </select>
      ) : (
        <div style={{ display: 'flex', gap: '8px' }}>
          <input
            type="text"
            name={name}
            value={value || ''}
            onChange={onChange}
            placeholder={placeholder}
            autoFocus
            style={{ flex: 1 }}
          />
          <button
            type="button"
            className="btn"
            title="Chọn từ danh sách"
            onClick={() => {
              setCustomMode(false)
              onChange({ target: { name, value: '' } })
            }}
            style={{ whiteSpace: 'nowrap', padding: '8px 10px' }}
          >
            <i className="fas fa-list"></i>
          </button>
        </div>
      )}
    </div>
  )
}

function getFileIcon(file) {
  const type = (file.type || '').toLowerCase()
  const name = (file.name || '').toLowerCase()
  if (type.includes('pdf') || name.endsWith('.pdf')) return 'fa-file-pdf'
  if (type.includes('word') || type.includes('document') || name.endsWith('.doc') || name.endsWith('.docx')) {
    return 'fa-file-word'
  }
  if (type.includes('image') || /\.(png|jpe?g|gif|webp)$/i.test(name)) return 'fa-file-image'
  return 'fa-file-alt'
}

function EmployeeModal({
  companyId,
  employee,
  isOpen,
  onClose,
  onSave,
  readOnly = false,
  departmentOptions = [],
  teamOptions = [],
  positionOptions = [],
  // Toàn bộ danh mục nhân sự (kể cả đã nghỉ việc) để chặn trùng mã ngay khi nhập.
  employees = []
}) {
  const [activeTab, setActiveTab] = useState('info')
  const [editingReadOnly, setEditingReadOnly] = useState(false)
  const [formData, setFormData] = useState({
    ho_va_ten: '',
    employeeId: '',
    email: '',
    sđt: '',
    chi_nhanh: 'HCM',
    bo_phan: '',
    team: '',
    vi_tri: '',
    is_leader: false,
    work_state: 'Đang làm việc',
    tinh_trang: 'Thử việc',
    ca_lam_viec: DEFAULT_ATTENDANCE_SHIFT.name,
    ngay_vao_lam: '',
    ngay_lam_chinh_thuc: '',
    loai_hop_dong: '',
    ngay_het_han: '',
    cccd: '',
    ngay_cap: '',
    noi_cap: '',
    dia_chi_thuong_tru: '',
    dia_chi_tam_tru: '',
    que_quan: '',
    ngan_hang: '',
    so_tk: '',
    ten_tai_khoan: '',
    ngay_sinh: '',
    gioi_tinh: '',
    tinh_trang_hon_nhan: '',
    avatarDataUrl: '',
    images: [],
    files: [],
    role: 'user',
    password: '',
    passwordConfirm: ''
  })
  const [avatarPreview, setAvatarPreview] = useState('')
  const [imagesPreview, setImagesPreview] = useState([])
  const [filesPreview, setFilesPreview] = useState([])
  const [showPassword, setShowPassword] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [hasExistingPassword, setHasExistingPassword] = useState(false)

  const [avatarUrlInput, setAvatarUrlInput] = useState('')
  const [galleryUrlInput, setGalleryUrlInput] = useState('')
  const [shiftOptions, setShiftOptions] = useState(DEFAULT_EMPLOYEE_SHIFT_OPTIONS)
  // Trùng mã phát hiện từ dữ liệu máy chủ lúc lưu (danh sách tại máy có thể cũ).
  const [serverCodeConflict, setServerCodeConflict] = useState(null)

  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    fbGet('hr/attendanceSettings/default')
      .then(storedSettings => {
        if (cancelled) return
        const options = getAttendanceShiftOptions(storedSettings)
          // Cài đặt ca trả về standardCheckIn/Out; đổi sang start/end để hiển thị.
          .map(shift => ({
            name: shift.name || shift.id,
            start: shift.standardCheckIn || shift.start || '',
            end: shift.standardCheckOut || shift.end || ''
          }))
          .filter(shift => shift.name)
        setShiftOptions(options.length ? options : DEFAULT_EMPLOYEE_SHIFT_OPTIONS)
      })
      .catch(() => {
        if (!cancelled) setShiftOptions(DEFAULT_EMPLOYEE_SHIFT_OPTIONS)
      })
    return () => { cancelled = true }
  }, [isOpen, companyId])

  const generateEmployeeId = () => {
    // Mã tự tạo cũng phải tránh trùng mã của nhân sự cũ (kể cả đã nghỉ việc).
    const baseId = `NV${Date.now().toString().slice(-6)}`
    const nextId = suggestAvailableEmployeeCode(baseId, employees)
    setFormData(prev => ({ ...prev, employeeId: nextId }))
  }

  useEffect(() => {
    if (!isOpen) return
    setActiveTab('info')
    setEditingReadOnly(false)
    setShowPassword(false)
    setPasswordError('')
    setServerCodeConflict(null)

    if (employee) {
      const normalizedFiles = normalizeFiles(employee.files || employee.documents || [])
      const initialDocs = normalizedFiles.length > 0
        ? normalizedFiles
        : (readOnly ? [] : [{ name: '', url: '', attachments: [] }])
      setHasExistingPassword(Boolean(employee.password || employee.hasPassword))
      setFormData({
        ho_va_ten: employee.ho_va_ten || '',
        employeeId: employee.employeeId || '',
        email: employee.email || '',
        sđt: asIdentityText(employee.sđt ?? employee.sdt, 'phone'),
        chi_nhanh: employee.chi_nhanh || 'HCM',
        bo_phan: employee.bo_phan || '',
        team: employee.team || '',
        vi_tri: employee.vi_tri || '',
        is_leader: employee.is_leader === true,
        // Trạng thái (đang làm/nghỉ) và Tình trạng (thử việc/chính thức) là hai trường riêng.
        // Hồ sơ cũ chưa có Tình trạng thì để trống, không tự suy diễn.
        work_state: getEmployeeWorkState(employee),
        tinh_trang: getEmployeeStage(employee),
        ca_lam_viec: employee.ca_lam_viec || DEFAULT_ATTENDANCE_SHIFT.name,
        ngay_vao_lam: employee.ngay_vao_lam || '',
        ngay_lam_chinh_thuc: employee.ngay_lam_chinh_thuc || '',
        loai_hop_dong: employee.loai_hop_dong || '',
        ngay_het_han: employee.ngay_het_han || '',
        cccd: asIdentityText(employee.cccd, 'cccd'),
        ngay_cap: employee.ngay_cap || '',
        noi_cap: employee.noi_cap || '',
        dia_chi_thuong_tru: employee.dia_chi_thuong_tru || '',
        dia_chi_tam_tru: employee.dia_chi_tam_tru || '',
        que_quan: employee.que_quan || '',
        ngan_hang: employee.ngan_hang || employee.bank_name || '',
        so_tk: asIdentityText(employee.so_tk ?? employee.bank_account_number, 'generic'),
        ten_tai_khoan: employee.ten_tai_khoan || employee.bank_account_name || '',
        ngay_sinh: employee.ngay_sinh || employee.dob || '',
        gioi_tinh: employee.gioi_tinh || '',
        tinh_trang_hon_nhan: employee.tinh_trang_hon_nhan || '',
        avatarDataUrl: employee.avatarDataUrl || employee.avatarUrl || employee.avatar || '',
        images: employee.images || [],
        files: initialDocs,
        role: employee.role || 'user',
        password: '',
        passwordConfirm: ''
      })

      const initialAvatar = employee.avatarDataUrl || employee.avatarUrl || employee.avatar || ''
      setAvatarPreview(initialAvatar)
      if (initialAvatar.startsWith('http')) {
        setAvatarUrlInput(initialAvatar)
      } else {
        setAvatarUrlInput('')
      }

      setImagesPreview(employee.images || [])
      setFilesPreview(initialDocs)

      if (employee.id && employee.hasPassword === undefined) {
        supabase
          .from('users')
          .select('password')
          .eq('id', employee.id)
          .maybeSingle()
          .then(({ data }) => {
            setHasExistingPassword(Boolean(data?.password))
          })
          .catch(() => {})
      }
    } else {
      resetForm()
      generateEmployeeId()
      setHasExistingPassword(false)
      setFormData(prev => ({ ...prev, password: '123456', passwordConfirm: '123456' }))
    }
  }, [employee, isOpen, readOnly, companyId])

  const resetForm = () => {
    const emptyDoc = [{ name: '', url: '', attachments: [] }]
    setFormData({
      ho_va_ten: '',
      employeeId: '',
      email: '',
      sđt: '',
      chi_nhanh: 'HCM',
      bo_phan: '',
      team: '',
      vi_tri: '',
      is_leader: false,
      work_state: 'Đang làm việc',
      tinh_trang: 'Thử việc',
      ca_lam_viec: DEFAULT_ATTENDANCE_SHIFT.name,
      ngay_vao_lam: '',
      ngay_lam_chinh_thuc: '',
      loai_hop_dong: '',
      ngay_het_han: '',
      cccd: '',
      ngay_cap: '',
      noi_cap: '',
      dia_chi_thuong_tru: '',
      dia_chi_tam_tru: '',
      que_quan: '',
      ngan_hang: '',
      so_tk: '',
      ten_tai_khoan: '',
      ngay_sinh: '',
      gioi_tinh: '',
      tinh_trang_hon_nhan: '',
      avatarDataUrl: '',
      images: [],
      files: emptyDoc,
      role: 'user',
      password: '123456',
      passwordConfirm: '123456'
    })
    setAvatarPreview('')
    setImagesPreview([])
    setFilesPreview(emptyDoc)
    setAvatarUrlInput('')
    setGalleryUrlInput('')
    setActiveTab('info')
    setEditingReadOnly(false)
    setShowPassword(false)
    setPasswordError('')
    setHasExistingPassword(false)
  }

  const editable = !readOnly || editingReadOnly

  // Mã trùng với bất kỳ hồ sơ nào khác (gồm cả người đã nghỉ việc) thì không
  // cho lưu: chấm công được khớp theo mã nên mã trùng sẽ ghi cho hồ sơ cũ.
  const typedEmployeeCode = String(formData.employeeId || '').trim()
  const localCodeConflict = findEmployeeCodeConflict(typedEmployeeCode, employees, {
    excludeEmployeeId: employee?.id || ''
  })
  const serverConflictForTypedCode = serverCodeConflict &&
    normalizeEmployeeCodeKey(serverCodeConflict.code) === normalizeEmployeeCodeKey(typedEmployeeCode)
    ? serverCodeConflict.employee
    : null
  const codeConflict = localCodeConflict || serverConflictForTypedCode
  const suggestedEmployeeCode = codeConflict
    ? suggestAvailableEmployeeCode(typedEmployeeCode, [...employees, codeConflict], {
        excludeEmployeeId: employee?.id || '',
        forceDifferent: !localCodeConflict
      })
    : ''
  const codeConflictName = codeConflict
    ? String(codeConflict.ho_va_ten || codeConflict.name || '').trim()
    : ''
  const codeConflictStatus = codeConflict
    ? String(getEmployeeEmploymentStatus(codeConflict) || '').trim()
    : ''

  const applySuggestedEmployeeCode = () => {
    if (!suggestedEmployeeCode) return
    setServerCodeConflict(null)
    setFormData(prev => ({ ...prev, employeeId: suggestedEmployeeCode }))
  }

  const startAddDocuments = () => {
    setEditingReadOnly(true)
    setActiveTab('documents')
    if (filesPreview.length === 0) {
      syncDocuments([{ name: '', url: '', attachments: [] }])
    } else if (getFilledDocuments().length === filesPreview.length) {
      // đã có giấy tờ đầy đủ → thêm 1 dòng trống để nhập tiếp
      syncDocuments([...filesPreview, { name: '', url: '', attachments: [] }])
    }
  }

  const syncDocuments = (docs) => {
    setFilesPreview(docs)
    setFormData(prev => ({ ...prev, files: docs }))
  }

  const handleChange = (e) => {
    const { name, value } = e.target
    // SĐT/CCCD/Số TK luôn là chuỗi (input text) — không Number()/parseInt để mất số 0 đầu.
    const nextValue = (name === 'sđt' || name === 'sdt' || name === 'cccd' || name === 'so_tk')
      ? String(value ?? '')
      : value
    setFormData({
      ...formData,
      [name]: nextValue
    })
    if (name === 'password' || name === 'passwordConfirm') {
      setPasswordError('')
    }
    if (name === 'employeeId') {
      setServerCodeConflict(null)
    }
  }

  const resetPasswordDefault = () => {
    setFormData(prev => ({
      ...prev,
      password: '123456',
      passwordConfirm: '123456'
    }))
    setPasswordError('')
    setShowPassword(true)
  }

  const validatePasswordFields = () => {
    const pwd = (formData.password || '').trim()
    const confirm = (formData.passwordConfirm || '').trim()
    const isCreate = !(employee && employee.id)

    if (isCreate) {
      if (!pwd) {
        setPasswordError('Vui lòng nhập mật khẩu đăng nhập')
        return null
      }
      if (pwd.length < 4) {
        setPasswordError('Mật khẩu tối thiểu 4 ký tự')
        return null
      }
      if (pwd !== confirm) {
        setPasswordError('Xác nhận mật khẩu không khớp')
        return null
      }
      return pwd
    }

    // Sửa: để trống = giữ nguyên mật khẩu cũ
    if (!pwd && !confirm) return undefined
    if (!pwd) {
      setPasswordError('Vui lòng nhập mật khẩu mới')
      return null
    }
    if (pwd.length < 4) {
      setPasswordError('Mật khẩu tối thiểu 4 ký tự')
      return null
    }
    if (pwd !== confirm) {
      setPasswordError('Xác nhận mật khẩu không khớp')
      return null
    }
    return pwd
  }

  const handleAvatarChange = async (e) => {
    const file = e.target.files[0]
    if (!file) return

    if (file.type.startsWith('image/')) {
      const reader = new FileReader()
      reader.onload = (ev) => {
        const dataUrl = ev.target.result
        setAvatarPreview(dataUrl)
        setFormData({ ...formData, avatarDataUrl: dataUrl })
      }
      reader.readAsDataURL(file)
    }
  }

  const handleImagesChange = async (e) => {
    const files = Array.from(e.target.files)
    const newImages = []

    for (const file of files) {
      if (file.type.startsWith('image/')) {
        const reader = new FileReader()
        reader.onload = (ev) => {
          newImages.push(ev.target.result)
          if (newImages.length === files.length) {
            setImagesPreview([...imagesPreview, ...newImages])
            setFormData({
              ...formData,
              images: [...formData.images, ...newImages]
            })
          }
        }
        reader.readAsDataURL(file)
      }
    }
  }

  const addDocumentRow = () => {
    syncDocuments([...filesPreview, { name: '', url: '', attachments: [] }])
  }

  const updateDocumentRow = (index, field, value) => {
    const next = filesPreview.map((doc, i) => (
      i === index ? { ...doc, [field]: value } : doc
    ))
    syncDocuments(next)
  }

  const handleRowFileUpload = (index, e) => {
    const selectedFiles = Array.from(e.target.files || [])
    if (selectedFiles.length === 0) return

    Promise.all(selectedFiles.map(file => new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = (ev) => resolve({
        name: file.name,
        data: ev.target.result,
        type: file.type
      })
      reader.onerror = reject
      reader.readAsDataURL(file)
    }))).then((newAttachments) => {
      const next = filesPreview.map((doc, i) => (
        i === index
          ? {
              ...doc,
              attachments: [...(doc.attachments || []), ...newAttachments]
            }
          : doc
      ))
      syncDocuments(next)
    })
    e.target.value = ''
  }

  const removeRowAttachment = (rowIndex, attachmentIndex) => {
    const next = filesPreview.map((doc, i) => (
      i === rowIndex
        ? {
            ...doc,
            attachments: (doc.attachments || []).filter((_, fileIndex) => fileIndex !== attachmentIndex)
          }
        : doc
    ))
    syncDocuments(next)
  }

  const openDocument = (file) => {
    if (file.url) {
      window.open(file.url, '_blank', 'noopener,noreferrer')
      return
    }
    if (file.data) {
      const link = document.createElement('a')
      link.href = file.data
      link.download = file.name || 'document'
      link.target = '_blank'
      link.click()
    }
  }

  const removeImage = (index) => {
    const newImages = imagesPreview.filter((_, i) => i !== index)
    setImagesPreview(newImages)
    setFormData({ ...formData, images: newImages })
  }

  const removeDocumentRow = (index) => {
    const next = filesPreview.filter((_, i) => i !== index)
    syncDocuments(next.length > 0 ? next : [{ name: '', url: '', attachments: [] }])
  }

  const getFilledDocuments = () => filesPreview.filter(doc =>
    (doc.name && doc.name.trim()) || doc.url || (doc.attachments || []).length > 0
  )

  const processImageUrl = (url) => {
    if (!url) return ''

    const driveRegex = /\/d\/([^/?]+)|id=([^&]+)/
    const match = url.match(driveRegex)

    if (match) {
      const id = match[1] || match[2]
      if (id) {
        return `https://lh3.googleusercontent.com/d/${id}`
      }
    }

    return url
  }

  const handleAvatarUrlChange = (e) => {
    const rawUrl = e.target.value
    setAvatarUrlInput(rawUrl)

    const displayUrl = processImageUrl(rawUrl)
    setAvatarPreview(displayUrl)
    setFormData({ ...formData, avatarDataUrl: displayUrl })
  }

  const handleAddGalleryUrl = () => {
    if (!galleryUrlInput) return

    const displayUrl = processImageUrl(galleryUrlInput)
    const newImages = [...imagesPreview, displayUrl]
    setImagesPreview(newImages)
    setFormData({
      ...formData,
      images: [...formData.images, displayUrl]
    })
    setGalleryUrlInput('')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (readOnly && !editingReadOnly) return

    const nextPassword = validatePasswordFields()
    if (nextPassword === null) {
      setActiveTab('info')
      return
    }

    if (typedEmployeeCode) {
      if (localCodeConflict) {
        setServerCodeConflict({ code: typedEmployeeCode, employee: localCodeConflict })
        setActiveTab('info')
        return
      }
      try {
        // Kiểm tra lại trên dữ liệu máy chủ: danh sách tại máy có thể chưa có
        // hồ sơ cũ (VD: người đã nghỉ việc tạo ở phiên khác).
        const serverConflict = await findServerEmployeeCodeConflict(typedEmployeeCode, {
          excludeEmployeeId: employee?.id || ''
        })
        if (serverConflict) {
          setServerCodeConflict({ code: typedEmployeeCode, employee: serverConflict })
          setActiveTab('info')
          return
        }
      } catch (directoryError) {
        // Không chặn lưu khi không đọc được danh mục; ràng buộc duy nhất ở
        // cơ sở dữ liệu bên dưới vẫn bảo vệ mã trùng chính xác.
        console.error('Không kiểm tra được mã nhân viên trùng trên máy chủ:', directoryError)
      }
    }

    try {
      const oldStatus = employee ? getEmployeeEmploymentStatus(employee) : ''
      const employmentFields = composeEmploymentFields({
        workState: formData.work_state,
        stage: formData.tinh_trang
      })
      const newStatus = employmentFields.trang_thai
      const filledDocs = getFilledDocuments()
      const payloadForm = { ...formData, ...employmentFields, files: filledDocs }
      delete payloadForm.work_state
      if (employee && oldStatus !== 'Nghỉ việc' && newStatus === 'Nghỉ việc') {
        const { rows: directory } = await loadEmployeeDirectory()
        payloadForm.employeeId = getNextFormerEmployeeCode(payloadForm.employeeId || employee.employeeId, directory, {
          excludeEmployeeId: employee.id
        })
      }
      const contract = {
        contractType: String(formData.loai_hop_dong || '').trim(),
        contractEndDate: formData.ngay_het_han || ''
      }
      delete payloadForm.password
      delete payloadForm.passwordConfirm
      let savedEmployeeId = employee?.id || ''

      if (employee && employee.id) {
        const dbPayload = { ...mapAppToUser(payloadForm) }
        // This form does not edit salary; do not overwrite existing values with blanks.
        delete dbPayload.total_salary
        delete dbPayload.salary_mechanism
        if (nextPassword) {
          dbPayload.password = nextPassword
        }
        if (!employee.profileComplete) {
          delete dbPayload.documents
          delete dbPayload.images
        }
        const mutationResult = await runUsersMutationWithSchemaFallback(
          (payload) => supabase
            .from('users')
            .update(payload)
            .eq('id', employee.id),
          dbPayload
        )
        const { error } = mutationResult

        if (error) throw error

        if (editable && oldStatus !== newStatus) {
          const historyPayload = {
            employee_id: employee.id,
            employee_code: employee.employeeId || '',
            employee_name: formData.ho_va_ten || employee.ho_va_ten || '',
            new_status: newStatus,
            old_status: oldStatus,
            effective_date: new Date().toISOString().split('T')[0],
            actor: 'HR',
            note: 'Cập nhật trạng thái nhân sự'
          }

          const { error: historyError } = await supabase
            .from('employee_status_history')
            .insert([historyPayload])

          if (historyError) {
            console.error('Error logging status history:', historyError)
          }
        }
      } else {
        if (readOnly) return
        if ('id' in formData) delete formData.id

        const dbPayload = { ...mapAppToUser(payloadForm) }
        delete dbPayload.total_salary
        delete dbPayload.salary_mechanism
        dbPayload.password = nextPassword || '123456'
        dbPayload.id = crypto.randomUUID()
        savedEmployeeId = dbPayload.id

        const mutationResult = await runUsersMutationWithSchemaFallback(
          (payload) => supabase
            .from('users')
            .insert([payload]),
          dbPayload
        )
        const { error } = mutationResult

        if (error) throw error
      }
      if (contract.contractType || contract.contractEndDate || employee?.loai_hop_dong || employee?.ngay_het_han) {
        try {
          await fbSet(`hr/employeeContracts/${employeeContractKey(companyId, savedEmployeeId)}`, contract)
        } catch (contractError) {
          console.error('Không lưu được thông tin hợp đồng:', contractError)
          onSave()
          onClose()
          resetForm()
          alert('Hồ sơ nhân viên đã lưu, nhưng thông tin hợp đồng chưa lưu được. Hãy mở lại hồ sơ để nhập lại hợp đồng.')
          return
        }
      }
      onSave()
      onClose()
      resetForm()
    } catch (error) {
      const errorText = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`
      if (typedEmployeeCode && /users_employee_id_unique|users_username_unique|key \((employee_id|username)\)/i.test(errorText)) {
        // Hai HR cùng lưu một mã: giữ nguyên form, báo trùng và gợi ý mã khác
        // thay vì chỉ hiện lỗi kỹ thuật của cơ sở dữ liệu.
        setServerCodeConflict({
          code: typedEmployeeCode,
          employee: { id: '__employee_code_conflict__', employeeId: typedEmployeeCode }
        })
        setActiveTab('info')
        return
      }
      alert('Lỗi khi lưu: ' + error.message)
    }
  }

  if (!isOpen) return null

  const getTitle = () => {
    if (readOnly && !editingReadOnly) return 'Chi tiết hồ sơ nhân viên'
    return employee ? 'Sửa nhân viên' : 'Thêm nhân viên mới'
  }

  return (
    <div className="modal show" onClick={onClose}>
      <div className="modal-content modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>
            <i className={readOnly && !editingReadOnly ? 'fas fa-eye' : 'fas fa-user'}></i>
            {' '}
            {getTitle()}
          </h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {readOnly && !editingReadOnly && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setEditingReadOnly(true)}
              >
                <i className="fas fa-pen"></i>
                {' '}Sửa hồ sơ
              </button>
            )}
            <button className="modal-close" onClick={onClose}>&times;</button>
          </div>
        </div>
        <div className="modal-body">
          <div className="modal-tabs">
            <button
              type="button"
              className={`tab-btn ${activeTab === 'info' ? 'active' : ''}`}
              onClick={() => setActiveTab('info')}
            >
              <i className="fas fa-id-card"></i>
              Thông tin
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'documents' ? 'active' : ''}`}
              onClick={() => setActiveTab('documents')}
            >
              <i className="fas fa-folder-open"></i>
              Giấy tờ liên quan
              {getFilledDocuments().length > 0 && (
                <span style={{
                  background: 'var(--primary)',
                  color: '#fff',
                  borderRadius: '999px',
                  padding: '1px 8px',
                  fontSize: '0.75rem'
                }}>
                  {getFilledDocuments().length}
                </span>
              )}
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            {activeTab === 'info' && (
              <>
                {!editable ? (
                  <div className="employee-profile-header">
                    {avatarPreview ? (
                      <img
                        src={avatarPreview}
                        alt={formData.ho_va_ten || 'Avatar'}
                        className="employee-profile-avatar"
                      />
                    ) : (
                      <div className="employee-profile-avatar placeholder">
                        <i className="fas fa-user"></i>
                      </div>
                    )}
                    <div className="employee-profile-meta">
                      <h4>{formData.ho_va_ten || '—'}</h4>
                      <p><strong>Mã NV:</strong> {formData.employeeId || '—'}</p>
                      <p><strong>Vị trí:</strong> {formData.vi_tri || '—'} {formData.bo_phan ? `· ${formData.bo_phan}` : ''}{formData.team ? ` · Team ${formData.team}` : ''}{formData.is_leader ? ' · Leader' : ''}</p>
                      <p><strong>Trạng thái:</strong> {formData.work_state || '—'} · <strong>Tình trạng:</strong> {formData.tinh_trang || '—'}</p>
                    </div>
                  </div>
                ) : (
                  <div className="form-group">
                    <label>Ảnh đại diện</label>
                    {avatarPreview && (
                      <div className="employee-avatar-preview-wrap">
                        <img
                          src={avatarPreview}
                          alt="Avatar"
                          className="employee-avatar-preview"
                        />
                      </div>
                    )}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleAvatarChange}
                      />
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.9em', color: '#666' }}>Hoặc nhập link ảnh:</span>
                        <input
                          type="text"
                          placeholder="https://example.com/avatar.jpg"
                          value={avatarUrlInput}
                          onChange={handleAvatarUrlChange}
                          style={{ flex: 1 }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="form-row">
                  <div className="form-group">
                    <label>Mã nhân viên *</label>
                    <input
                      type="text"
                      name="employeeId"
                      value={formData.employeeId}
                      onChange={handleChange}
                      placeholder="Hệ thống tự tạo (VD: NV001)"
                      required
                      disabled={!editable}
                      aria-invalid={editable && Boolean(codeConflict) ? 'true' : undefined}
                      style={editable && codeConflict ? { borderColor: '#dc2626' } : undefined}
                    />
                    {editable && codeConflict && (
                      <div className="emp-code-conflict" role="alert">
                        <span>
                          <i className="fas fa-triangle-exclamation"></i>
                          {' '}Mã “{typedEmployeeCode}” đã được dùng{codeConflictName ? ` cho ${codeConflictName}` : ''}{codeConflictStatus ? ` (${codeConflictStatus})` : ''}.
                          Không thể lưu mã trùng — chấm công theo mã sẽ ghi cho hồ sơ cũ.
                          {suggestedEmployeeCode && (
                            <> Gợi ý dùng mã <strong>{suggestedEmployeeCode}</strong>.</>
                          )}
                        </span>
                        {suggestedEmployeeCode && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={applySuggestedEmployeeCode}
                          >
                            Dùng mã {suggestedEmployeeCode}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Họ và tên *</label>
                    <input
                      type="text"
                      name="ho_va_ten"
                      value={formData.ho_va_ten}
                      onChange={handleChange}
                      required
                      disabled={!editable}
                    />
                  </div>
                  <div className="form-group">
                    <label>Email</label>
                    <input
                      type="email"
                      name="email"
                      value={formData.email}
                      onChange={handleChange}
                      disabled={!editable}
                      placeholder="email liên hệ"
                    />
                  </div>
                </div>

                <div className="emp-password-box">
                  <div className="emp-password-box__head">
                    <div>
                      <strong>Quản trị mật khẩu</strong>
                      <p>
                        {employee?.id
                          ? (hasExistingPassword
                              ? 'Tài khoản đã có mật khẩu. Để trống nếu không đổi.'
                              : 'Chưa có mật khẩu — nhập mật khẩu mới bên dưới.')
                          : 'Mật khẩu mặc định khi tạo mới: 123456 (có thể đổi).'}
                      </p>
                    </div>
                    {employee?.id && (
                      <span className={`emp-password-badge ${hasExistingPassword ? 'is-set' : 'is-empty'}`}>
                        {hasExistingPassword ? 'Đã thiết lập' : 'Chưa có'}
                      </span>
                    )}
                  </div>

                  {!editable ? (
                    <div className="form-row">
                      <div className="form-group">
                        <label>Mật khẩu</label>
                        <input type="password" value="********" disabled readOnly />
                      </div>
                      <div className="form-group" style={{ display: 'flex', alignItems: 'flex-end' }}>
                        <small className="text-muted">Nhấn “Sửa hồ sơ” để đổi / đặt lại mật khẩu</small>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="form-row">
                        <div className="form-group">
                          <label>
                            {employee?.id ? 'Mật khẩu mới' : 'Mật khẩu *'}
                          </label>
                          <div className="emp-password-input">
                            <input
                              type={showPassword ? 'text' : 'password'}
                              name="password"
                              value={formData.password}
                              onChange={handleChange}
                              placeholder={employee?.id ? 'Để trống nếu giữ nguyên' : 'Nhập mật khẩu'}
                              autoComplete="new-password"
                              required={!employee?.id}
                            />
                            <button
                              type="button"
                              className="emp-password-toggle"
                              onClick={() => setShowPassword(v => !v)}
                              title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                            >
                              <i className={`fas ${showPassword ? 'fa-eye-slash' : 'fa-eye'}`}></i>
                            </button>
                          </div>
                        </div>
                        <div className="form-group">
                          <label>Xác nhận mật khẩu{!employee?.id ? ' *' : ''}</label>
                          <input
                            type={showPassword ? 'text' : 'password'}
                            name="passwordConfirm"
                            value={formData.passwordConfirm}
                            onChange={handleChange}
                            placeholder="Nhập lại mật khẩu"
                            autoComplete="new-password"
                            required={!employee?.id}
                          />
                        </div>
                      </div>
                      <div className="emp-password-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={resetPasswordDefault}
                        >
                          <i className="fas fa-key"></i> Đặt lại mặc định (123456)
                        </button>
                        {passwordError && (
                          <span className="emp-password-error">{passwordError}</span>
                        )}
                      </div>
                    </>
                  )}
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>SĐT</label>
                    <input
                      type="text"
                      name="sđt"
                      value={formData.sđt}
                      onChange={handleChange}
                      inputMode="numeric"
                      autoComplete="tel"
                      placeholder="VD: 0912345678"
                      disabled={!editable}
                    />
                  </div>
                  <div className="form-group">
                    <label>Chi nhánh</label>
                    <select
                      name="chi_nhanh"
                      value={formData.chi_nhanh}
                      onChange={handleChange}
                      disabled={!editable}
                    >
                      <option value="HCM">HCM</option>
                      <option value="Hà Nội">Hà Nội</option>
                    </select>
                  </div>
                </div>

                <div className="form-row">
                  <SelectOrCreateField
                    label="Bộ phận"
                    name="bo_phan"
                    value={formData.bo_phan}
                    options={departmentOptions}
                    onChange={handleChange}
                    disabled={!editable}
                    placeholder="Nhập bộ phận mới..."
                  />
                  <SelectOrCreateField
                    label="Team"
                    name="team"
                    value={formData.team}
                    options={teamOptions}
                    onChange={handleChange}
                    disabled={!editable}
                    placeholder="Nhập team mới..."
                  />
                  <SelectOrCreateField
                    label="Vị trí"
                    name="vi_tri"
                    value={formData.vi_tri}
                    options={positionOptions}
                    onChange={handleChange}
                    disabled={!editable}
                    placeholder="Nhập vị trí mới..."
                  />
                  <div className="form-group">
                    <label>Leader</label>
                    <select
                      name="is_leader"
                      value={formData.is_leader ? 'yes' : 'no'}
                      onChange={(event) => setFormData({ ...formData, is_leader: event.target.value === 'yes' })}
                      disabled={!editable}
                    >
                      <option value="no">Không</option>
                      <option value="yes">Có</option>
                    </select>
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Trạng thái</label>
                    <select
                      name="work_state"
                      value={formData.work_state}
                      onChange={handleChange}
                      disabled={!editable}
                    >
                      {WORK_STATE_OPTIONS.map(option => (
                        <option key={option} value={option}>{option}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Tình trạng</label>
                    <select
                      name="tinh_trang"
                      value={formData.tinh_trang}
                      onChange={handleChange}
                      disabled={!editable}
                    >
                      <option value="">Chưa xác định</option>
                      {EMPLOYMENT_STAGE_OPTIONS.map(option => (
                        <option key={option} value={option}>{option}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Ca làm việc</label>
                    <select
                      name="ca_lam_viec"
                      value={formData.ca_lam_viec}
                      onChange={handleChange}
                      disabled={!editable}
                    >
                      {formData.ca_lam_viec && !shiftOptions.some(shift => shift.name === formData.ca_lam_viec) && (
                        <option value={formData.ca_lam_viec}>{formData.ca_lam_viec} (dữ liệu cũ)</option>
                      )}
                      {shiftOptions.map(shift => (
                        <option key={shift.name} value={shift.name}>
                          {shift.name} ({shift.start} - {shift.end})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Ngày vào làm</label>
                    <input
                      type="date"
                      name="ngay_vao_lam"
                      value={formData.ngay_vao_lam}
                      onChange={handleChange}
                      disabled={!editable}
                    />
                  </div>
                  <div className="form-group">
                    <label>Ngày làm chính thức</label>
                    <input
                      type="date"
                      name="ngay_lam_chinh_thuc"
                      value={formData.ngay_lam_chinh_thuc}
                      onChange={handleChange}
                      disabled={!editable}
                    />
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Loại hợp đồng</label>
                    <input
                      type="text"
                      name="loai_hop_dong"
                      value={formData.loai_hop_dong}
                      onChange={handleChange}
                      placeholder="Ví dụ: Xác định thời hạn"
                      disabled={!editable}
                    />
                  </div>
                  <div className="form-group">
                    <label>Ngày hết hạn hợp đồng</label>
                    <input
                      type="date"
                      name="ngay_het_han"
                      value={formData.ngay_het_han}
                      onChange={handleChange}
                      disabled={!editable}
                    />
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>CCCD/CMND</label>
                    <input
                      type="text"
                      name="cccd"
                      value={formData.cccd}
                      onChange={handleChange}
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="VD: 001234567890"
                      disabled={!editable}
                    />
                  </div>
                  <div className="form-group">
                    <label>Ngày cấp</label>
                    <input
                      type="date"
                      name="ngay_cap"
                      value={formData.ngay_cap}
                      onChange={handleChange}
                      disabled={!editable}
                    />
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Nơi cấp</label>
                    <input
                      type="text"
                      name="noi_cap"
                      value={formData.noi_cap}
                      onChange={handleChange}
                      placeholder="Nơi cấp CCCD/CMND"
                      disabled={!editable}
                    />
                  </div>
                  <div className="form-group">
                    <label>Quê quán</label>
                    <input
                      type="text"
                      name="que_quan"
                      value={formData.que_quan}
                      onChange={handleChange}
                      placeholder="Quê quán"
                      disabled={!editable}
                    />
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Địa chỉ thường trú</label>
                    <input
                      type="text"
                      name="dia_chi_thuong_tru"
                      value={formData.dia_chi_thuong_tru}
                      onChange={handleChange}
                      placeholder="Địa chỉ thường trú"
                      disabled={!editable}
                    />
                  </div>
                  <div className="form-group">
                    <label>Địa chỉ tạm trú</label>
                    <input
                      type="text"
                      name="dia_chi_tam_tru"
                      value={formData.dia_chi_tam_tru}
                      onChange={handleChange}
                      placeholder="Địa chỉ tạm trú"
                      disabled={!editable}
                    />
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Ngân hàng</label>
                    <input
                      type="text"
                      name="ngan_hang"
                      value={formData.ngan_hang}
                      onChange={handleChange}
                      placeholder="Tên ngân hàng"
                      disabled={!editable}
                    />
                  </div>
                  <div className="form-group">
                    <label>Số TK</label>
                    <input
                      type="text"
                      name="so_tk"
                      value={formData.so_tk}
                      onChange={handleChange}
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="VD: 0123456789"
                      disabled={!editable}
                    />
                  </div>
                  <div className="form-group">
                    <label>Tên tài khoản</label>
                    <input
                      type="text"
                      name="ten_tai_khoan"
                      value={formData.ten_tai_khoan}
                      onChange={handleChange}
                      placeholder="Chủ tài khoản"
                      disabled={!editable}
                    />
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Ngày sinh</label>
                    <input
                      type="date"
                      name="ngay_sinh"
                      value={formData.ngay_sinh}
                      onChange={handleChange}
                      disabled={!editable}
                    />
                  </div>
                  <div className="form-group">
                    <label>Giới tính</label>
                    <select
                      name="gioi_tinh"
                      value={formData.gioi_tinh}
                      onChange={handleChange}
                      disabled={!editable}
                    >
                      <option value="">-- Chọn giới tính --</option>
                      <option value="Nam">Nam</option>
                      <option value="Nữ">Nữ</option>
                      <option value="Khác">Khác</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Tình trạng hôn nhân</label>
                    <select
                      name="tinh_trang_hon_nhan"
                      value={formData.tinh_trang_hon_nhan}
                      onChange={handleChange}
                      disabled={!editable}
                    >
                      <option value="">-- Chọn tình trạng --</option>
                      <option value="Độc thân">Độc thân</option>
                      <option value="Đã kết hôn">Đã kết hôn</option>
                      <option value="Ly hôn">Ly hôn</option>
                      <option value="Khác">Khác</option>
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <label>Ảnh đính kèm</label>
                  {imagesPreview.length > 0 ? (
                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
                      {imagesPreview.map((img, idx) => (
                        <div key={idx} style={{ position: 'relative' }}>
                          <img
                            src={img}
                            alt={`Preview ${idx}`}
                            style={{
                              width: '80px',
                              height: '80px',
                              objectFit: 'cover',
                              borderRadius: '4px'
                            }}
                          />
                          {editable && (
                            <button
                              type="button"
                              onClick={() => removeImage(idx)}
                              style={{
                                position: 'absolute',
                                top: '4px',
                                right: '4px',
                                background: 'var(--danger)',
                                color: '#fff',
                                border: 'none',
                                borderRadius: '4px',
                                padding: '2px 6px',
                                cursor: 'pointer'
                              }}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    !editable && <p style={{ color: '#64748b', margin: '0 0 8px' }}>Chưa có ảnh đính kèm</p>
                  )}
                  {editable && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={handleImagesChange}
                      />
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                        <input
                          type="text"
                          placeholder="Nhập link ảnh..."
                          value={galleryUrlInput}
                          onChange={(e) => setGalleryUrlInput(e.target.value)}
                          style={{ flex: 1 }}
                        />
                        <button
                          type="button"
                          className="btn"
                          onClick={handleAddGalleryUrl}
                          style={{ padding: '8px 15px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer' }}
                        >
                          Thêm
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {activeTab === 'documents' && (
              <>
                {!editable ? (
                  <>
                    {getFilledDocuments().length > 0 ? (
                      <div className="document-list">
                        {getFilledDocuments().map((file, idx) => (
                          <div key={idx} className="document-item">
                            <div className="document-item-info">
                              <i className={`fas ${getFileIcon(file)}`} style={{ color: '#2563eb' }}></i>
                              <div style={{ minWidth: 0 }}>
                                <span style={{ display: 'block', fontWeight: 600 }}>{file.name || `Giấy tờ ${idx + 1}`}</span>
                                {(file.url || (file.attachments || []).length > 0) && (
                                  <span style={{ display: 'block', fontSize: '0.82rem', color: '#64748b' }}>
                                    {file.url || `${file.attachments.length} file đã tải lên`}
                                  </span>
                                )}
                              </div>
                            </div>
                            {(file.url || (file.attachments || []).length > 0) && (
                              <div className="document-item-actions">
                                {file.url && (
                                  <button type="button" className="btn" onClick={() => openDocument(file)} title="Mở link">
                                    <i className="fas fa-external-link-alt"></i>
                                  </button>
                                )}
                                {(file.attachments || []).map((attachment, attachmentIndex) => (
                                  <button
                                    key={attachmentIndex}
                                    type="button"
                                    className="btn"
                                    onClick={() => openDocument(attachment)}
                                    title={`Tải xuống ${attachment.name}`}
                                  >
                                    <i className="fas fa-download"></i>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="document-empty">
                        <i className="fas fa-folder-open" style={{ fontSize: '1.5rem', marginBottom: '8px', display: 'block' }}></i>
                        Chưa có giấy tờ liên quan
                      </div>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={startAddDocuments}
                      style={{ marginTop: '14px' }}
                    >
                      <i className="fas fa-plus"></i>
                      {' '}Thêm giấy tờ
                    </button>
                  </>
                ) : (
                  <div className="document-rows">
                    <div className="document-rows__head">
                      <span>Tên giấy tờ</span>
                      <span>Link / File</span>
                      <span></span>
                    </div>
                    {filesPreview.map((doc, idx) => (
                      <div key={idx} className="document-row">
                        <div className="document-row__name">
                          <i className={`fas ${getFileIcon(doc)}`}></i>
                          <input
                            type="text"
                            placeholder="VD: CCCD, HĐLĐ..."
                            value={doc.name || ''}
                            onChange={(e) => updateDocumentRow(idx, 'name', e.target.value)}
                          />
                        </div>
                        <div className="document-row__file">
                          <input
                            type="text"
                            placeholder="https://drive.google.com/..."
                            value={doc.url || ''}
                            onChange={(e) => updateDocumentRow(idx, 'url', e.target.value)}
                          />
                          <label className="btn document-row__upload" title="Tải lên một hoặc nhiều file">
                            <i className="fas fa-upload"></i>
                            <input
                              type="file"
                              multiple
                              onChange={(e) => handleRowFileUpload(idx, e)}
                              style={{ display: 'none' }}
                            />
                          </label>
                          {(doc.attachments || []).length > 0 && (
                            <div className="document-row__attachments">
                              {doc.attachments.map((attachment, attachmentIndex) => (
                                <span className="document-row__attachment" key={`${attachment.name}-${attachmentIndex}`}>
                                  <i className={`fas ${getFileIcon(attachment)}`}></i>
                                  <span title={attachment.name}>{attachment.name}</span>
                                  <button
                                    type="button"
                                    title={`Xóa ${attachment.name}`}
                                    onClick={() => removeRowAttachment(idx, attachmentIndex)}
                                  >
                                    <i className="fas fa-times"></i>
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          className="btn document-row__remove"
                          title="Xóa dòng"
                          onClick={() => removeDocumentRow(idx)}
                        >
                          <i className="fas fa-trash"></i>
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={addDocumentRow}
                      style={{ alignSelf: 'flex-start', marginTop: '4px' }}
                    >
                      <i className="fas fa-plus"></i>
                      {' '}Thêm dòng
                    </button>
                    <p className="document-rows__hint">
                      <i className="fas fa-circle-info"></i>
                      Mỗi dòng có thể nhập link và tải lên nhiều file cùng lúc. Bấm “Thêm dòng” để thêm giấy tờ mới.
                    </p>
                  </div>
                )}
              </>
            )}

            <div className="form-actions" style={{ marginTop: '20px', display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={onClose}>
                {readOnly && !editingReadOnly ? 'Đóng' : 'Hủy'}
              </button>
              {editable && (
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={Boolean(codeConflict)}
                  title={codeConflict ? 'Mã nhân viên đã trùng với hồ sơ cũ, hãy dùng mã gợi ý' : undefined}
                >
                  <i className="fas fa-save"></i>
                  Lưu
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

export default EmployeeModal
