import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { push } = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }), useRouter: () => ({ push }),
  RouterLink: { template: '<a><slot /></a>' },
}))
vi.mock('../src/composables/useProducts', async () => {
  const { ref } = await import('vue')
  const { mockProducts } = await import('../src/data/products')
  return { useProducts: () => ({ products: ref(mockProducts), status: ref('success'), error: ref(''), source: 'mock', loadProducts: vi.fn() }) }
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.resetModules()
})

describe.each(['api', 'mock'] as const)('phone format flow (%s)', (mode) => {
  it.each(['0912345678', '0912-345-678', '0912 345 678', ' 0912-345-678 ', ''])('preserves input %j from contact to confirmation and submission', async (phone) => {
    vi.stubEnv('PROD', false)
    vi.stubEnv('VITE_TICKET_API_MODE', mode)
    vi.resetModules()
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ticket_id: 'CS-PHONE', created_at: '2026-11-27T08:00:00Z', ticket_status: 'received' })))
    vi.stubGlobal('fetch', fetchMock)
    const { useTicketDraft } = await import('../src/composables/useTicketDraft')
    const { draft, submittedTicket, resetDraft } = useTicketDraft()
    resetDraft()
    Object.assign(draft, { name: '測試顧客', email: 'test@example.com', productId: 'P001', issueType: 'preservation', description: '這是一段用於測試的商品問題描述。', privacyAccepted: true })
    const { default: ContactPage } = await import('../src/pages/ContactPage.vue')
    const contact = mount(ContactPage)
    await contact.get('#customer-phone').setValue(phone)
    expect(draft.phone).toBe(phone)
    await contact.get('form').trigger('submit')
    expect(push).toHaveBeenCalledWith('/confirm')
    expect(contact.find('#customer-phone.has-error').exists()).toBe(false)
    contact.unmount()

    const { default: ConfirmPage } = await import('../src/pages/ConfirmPage.vue')
    const confirmation = mount(ConfirmPage)
    const phoneCell = () => confirmation.findAll('.detail-grid > div').find((item) => item.get('dt').text() === '聯絡電話')!.get('dd').element.textContent
    expect(phoneCell()).toBe(phone || '未提供')
    await confirmation.get('.action-row button').trigger('click')
    await flushPromises()
    expect(push).toHaveBeenCalledWith('/success')
    expect(draft.phone).toBe(phone)
    expect(phoneCell()).toBe(phone || '未提供')
    expect(submittedTicket.value?.form.phone).toBe(phone)
    expect(submittedTicket.value?.source).toBe(mode)
    if (mode === 'api') {
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/tickets', expect.any(Object))
      const payload = JSON.parse(String(fetchMock.mock.calls[0]![1].body))
      expect(payload.phone).toBe(phone ? '0912345678' : '')
      expect(payload.email).toBe(draft.email)
    } else {
      expect(fetchMock).not.toHaveBeenCalled()
    }
    confirmation.unmount()
    resetDraft()
  })
})
