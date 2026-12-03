import { describe, it, expect } from 'vitest';
import { validateLogin, validateRegistration, isValid } from '../js/validate.js';

const validReg = {
  email: 'mari@example.com',
  password: 'hunter2hunter2',
  first_name: 'Mari',
  last_name: 'Tamm',
  role: 'owner',
};

describe('login form', () => {
  it('accepts a filled form', () => {
    expect(validateLogin({ email: 'a@b.co', password: 'x' })).toEqual({});
  });

  it('requires email and password', () => {
    expect(validateLogin({})).toHaveProperty('email');
    expect(validateLogin({})).toHaveProperty('password');
  });
});

describe('registration form', () => {
  it('accepts a fully valid registration', () => {
    expect(validateRegistration(validReg)).toEqual({});
    expect(isValid(validateRegistration(validReg))).toBe(true);
  });

  it('requires every field', () => {
    const errors = validateRegistration({});
    expect(Object.keys(errors).sort()).toEqual([
      'email', 'first_name', 'last_name', 'password', 'role',
    ]);
  });

  it('rejects a malformed email', () => {
    expect(validateRegistration({ ...validReg, email: 'nope' })).toHaveProperty('email');
    expect(validateRegistration({ ...validReg, email: 'a@b' })).toHaveProperty('email');
  });

  it('requires a password of at least 8 characters', () => {
    expect(validateRegistration({ ...validReg, password: 'short' })).toHaveProperty('password');
    expect(validateRegistration({ ...validReg, password: '12345678' })).toEqual({});
  });

  it('accepts only the three roles the schema defines', () => {
    for (const role of ['owner', 'caretaker', 'both']) {
      expect(validateRegistration({ ...validReg, role })).toEqual({});
    }
    expect(validateRegistration({ ...validReg, role: 'admin' })).toHaveProperty('role');
  });
});
