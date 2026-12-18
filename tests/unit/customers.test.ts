import { describe, expect, it } from 'vitest';
import {
  findCustomerByPhone,
  isValidEmail,
  isValidPhone,
  normalizePhoneDigits,
  validateCustomerInput,
} from '@/lib/customers';

describe('Task 2: customer phone & input validation', () => {
  it('normalizes 12-digit 91-prefixed Indian phone numbers', () => {
    expect(normalizePhoneDigits('+91 98765 43210')).toBe('9876543210');
    expect(normalizePhoneDigits('9876543210')).toBe('9876543210');
  });

  it('validates phone, email, and GSTIN', () => {
    expect(isValidPhone('+919876543210')).toBe(true);
    expect(isValidPhone('123')).toBe(false);
    expect(isValidEmail('')).toBe(true);
    expect(isValidEmail('bad-email')).toBe(false);

    const invalidGst = validateCustomerInput({
      name: 'Ravi',
      phone: '9876543210',
      gstin: 'SHORT',
    });
    expect(invalidGst.valid).toBe(false);

    const validRes = validateCustomerInput({
      name: ' Ravi ',
      phone: '9876543210',
      gstin: '29abcde1234f1z5',
    });
    expect(validRes.valid).toBe(true);
    expect(validRes.cleaned?.gstin).toBe('29ABCDE1234F1Z5');
  });

  it('matches known customers by normalized phone digits', () => {
    const found = findCustomerByPhone(
      [{ id: 'c1', name: 'Asha', phone: '+91 9876543210', salesCount: 1, totalBilled: 100 }],
      '9876543210',
    );
    expect(found?.id).toBe('c1');
  });
});
