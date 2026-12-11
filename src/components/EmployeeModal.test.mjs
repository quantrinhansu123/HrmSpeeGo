import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { webcrypto } from 'node:crypto'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

// Run the real EmployeeModal handlers with stubbed data layers (no network/DB writes).
const compiled = await build({
    stdin: {
        contents: `export { default as Modal } from './EmployeeModal.jsx';
            export { hooks } from 'react'; export { db } from '../services/supabase';`,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)), loader: 'jsx'
    },
    bundle: true, write: false, platform: 'node', format: 'cjs',
    jsx: 'transform', jsxFactory: 'h', jsxFragment: 'fragment',
    banner: { js: 'const fragment = "fragment"; const h = (type, props, ...children) => ({type, props: props || {}, children: children.flat(Infinity)});' },
    plugins: [{ name: 'employee-modal-test', setup(api) {
        api.onResolve({ filter: /^react$|[\\/]services[\\/](supabase|firebase|employeeDirectory)$/ }, args => ({ path: args.path, namespace: 'test' }))
        api.onLoad({ filter: /.*/, namespace: 'test' }, args => ({ contents:
            args.path === 'react' ? `
                export const hooks = { values: [], index: 0 };
                export const useState = initial => {
                    const i = hooks.index++;
                    if (!(i in hooks.values)) hooks.values[i] = initial;
                    return [hooks.values[i], value => { hooks.values[i] = typeof value === 'function' ? value(hooks.values[i]) : value }];
                };
                export const useEffect = () => {};
                export const useRef = initial => useState({ current: initial })[0];`
            : args.path.endsWith('firebase') ? `
                export const fbGet = async () => null;
                export const fbSet = async () => {};`
            : args.path.endsWith('employeeDirectory') ? `
                import { db } from '../services/supabase';
                const keyOf = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                export const fetchUsersDirectory = async () => db.rows.slice();
                export const findServerEmployeeCodeConflict = async (code, { excludeEmployeeId = '' } = {}) => {
                    const key = keyOf(code);
                    if (!key) return null;
                    return db.rows.find(row =>
                        String(row.id) !== String(excludeEmployeeId) &&
                        [row.employee_id, row.username].some(value => keyOf(value) === key)
                    ) || null;
                };`
            : `export const db = { rows: [], writes: [] };
                export const supabase = { from: table => ({
                    insert: async rows => { db.writes.push({ table, action: 'insert', rows }); return { error: null }; },
                    update: payload => ({ eq: async (key, value) => {
                        db.writes.push({ table, action: 'update', payload, key, value }); return { error: null };
                    } }),
                    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) })
                }) };`
        })) }
    }]
})

const nodes = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...tree.children.flatMap(nodes)]
const textOf = tree => typeof tree === 'string' || typeof tree === 'number' ? String(tree)
    : tree && typeof tree === 'object' ? tree.children.map(textOf).join(' ') : ''
globalThis.crypto ||= webcrypto

const harness = (serverRows = []) => {
    const module = { exports: {} }
    new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports)
    const { Modal, hooks, db } = module.exports
    db.rows = serverRows
    const alerts = []
    globalThis.alert = message => alerts.push(message)
    const baseProps = {
        isOpen: true, employee: null, employees: [], readOnly: false,
        companyId: 'speego-original', onClose: () => {}, onSave: () => {}
    }
    const render = (props = baseProps) => { hooks.index = 0; return Modal(props) }
    const setField = (props, name, value) => {
        const input = nodes(render(props)).find(node => node.type === 'input' && node.props?.name === name)
        assert.ok(input, `input ${name} rendered`)
        input.props.onChange({ target: { name, value } })
        return render(props)
    }
    const submit = async (props) => {
        const form = nodes(render(props)).find(node => node.type === 'form')
        assert.ok(form, 'form rendered')
        await form.props.onSubmit({ preventDefault: () => {} })
        return render(props)
    }
    return { db, alerts, render, setField, submit, baseProps }
}

const fillValidForm = (app, props, code) => {
    app.setField(props, 'employeeId', code)
    app.setField(props, 'ho_va_ten', 'Trần Văn B')
    app.setField(props, 'password', '123456')
    app.setField(props, 'passwordConfirm', '123456')
}

test('creating with a resigned employee code is blocked server-side and the suggested code saves', async () => {
    const app = harness([
        { id: 'old', employee_id: 'NV001', username: 'NV001', name: 'Nguyễn Văn A', employment_status: 'Nghỉ việc', status: '' }
    ])
    // The page list is empty/stale here: only the server check can catch the duplicate.
    const props = { ...app.baseProps, employees: [] }
    fillValidForm(app, props, 'nv-001')

    const blockedTree = await app.submit(props)
    assert.equal(app.db.writes.length, 0, app.alerts.join('\n'))
    const blockedText = textOf(blockedTree)
    assert.match(blockedText, /đã được dùng/)
    assert.match(blockedText, /Nguyễn Văn A/)
    assert.match(blockedText, /nv-002/)

    const applyButton = nodes(blockedTree).find(node =>
        node.type === 'button' && textOf(node).includes('Dùng mã'))
    assert.ok(applyButton, 'suggested-code button rendered')
    applyButton.props.onClick()

    const fixedTree = app.render(props)
    const codeInput = nodes(fixedTree).find(node => node.type === 'input' && node.props?.name === 'employeeId')
    assert.equal(codeInput.props.value, 'nv-002')

    await app.submit(props)
    assert.equal(app.db.writes.length, 1, app.alerts.join('\n'))
    assert.equal(app.db.writes[0].action, 'insert')
    assert.equal(app.db.writes[0].rows[0].employee_id, 'nv-002')
})

test('a code already in the loaded directory warns immediately and disables save', () => {
    const app = harness([])
    const props = {
        ...app.baseProps,
        employees: [{ id: 'old', employeeId: 'NV001', ho_va_ten: 'Nguyễn Văn A', trang_thai: 'Nghỉ việc' }]
    }
    const tree = app.setField(props, 'employeeId', 'NV001')
    const text = textOf(tree)
    assert.match(text, /đã được dùng/)
    assert.match(text, /Nghỉ việc/)
    assert.match(text, /NV002/)
    const submitButton = nodes(tree).find(node => node.type === 'button' && node.props?.type === 'submit')
    assert.ok(submitButton, 'submit button rendered')
    assert.equal(submitButton.props.disabled, true)
})
