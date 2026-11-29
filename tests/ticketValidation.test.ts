import { describe, expect, it } from 'vitest'
import type { TicketForm } from '../src/types/ticket'
import { isOrderRelatedIssue, validateTicket } from '../src/utils/ticketValidation'

function validForm(): TicketForm {
  return {
    name: '王小明',
    email: 'hello@example.com',
    phone: '',
    orderNumber: '',
    orderNumberUnavailable: false,
    productId: 'muscat',
    quantity: 1,
    channel: '官網線上購買',
    deliveryDate: '',
    issueType: 'preservation',
    description: '商品收到時有明顯碰撞痕跡。',
    photos: [],
    resolution: '補寄／換貨',
    privacyAccepted: true,
  }
}

describe('ticket form validation', () => {
  it('accepts a complete report and makes order number conditional', () => {
    expect(validateTicket(validForm())).toEqual({})
    expect(isOrderRelatedIssue('payment')).toBe(true)
    expect(isOrderRelatedIssue('quality')).toBe(true)
    expect(isOrderRelatedIssue('preservation')).toBe(false)
  })

  it('requires an order number for order-related issues unless unavailable is checked', () => {
    const form = validForm()
    form.issueType = 'quality'
    expect(validateTicket(form).orderNumber).toBeTruthy()
    form.orderNumberUnavailable = true
    expect(validateTicket(form).orderNumber).toBeUndefined()
  })

  it('allows an empty phone and validates a supplied Taiwan mobile number', () => {
    const form = validForm()
    for (const phone of ['', '0912345678', '0912-345-678', '0912 345 678', ' 0912-345-678 ']) {
      form.phone = phone
      expect(validateTicket(form).phone).toBeUndefined()
      expect(form.phone).toBe(phone)
    }
    for (const phone of ['21321', '091234567', '09123456789', '0212345678', '0912-345-67', '0912-345-6789', '0912-ABC-678', '09abcdefgh']) {
      form.phone = phone
      expect(validateTicket(form).phone).toBeTruthy()
    }
  })

  it('reports invalid email, short description, and missing consent', () => {
    const form = validForm()
    form.email = 'not-an-email'
    form.description = '太短'
    form.privacyAccepted = false
    const errors = validateTicket(form)
    expect(errors.email).toBeTruthy()
    expect(errors.description).toBeTruthy()
    expect(errors.privacyAccepted).toBeTruthy()
  })
})
