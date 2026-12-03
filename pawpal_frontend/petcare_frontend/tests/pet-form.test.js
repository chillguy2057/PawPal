import { describe, it, expect } from 'vitest';
import { validatePet, isValid, ANIMAL_TYPES } from '../js/validate.js';

/** A valid pet, so each test can vary exactly one field. */
const validPet = {
  name: 'Muki',
  animal_type: 'cat',
  category_id: 'cat-1',
  notes: '',
};

describe('pet form — required fields', () => {
  it('accepts a fully valid pet', () => {
    expect(validatePet(validPet)).toEqual({});
    expect(isValid(validatePet(validPet))).toBe(true);
  });

  it('requires a name', () => {
    expect(validatePet({ ...validPet, name: '' })).toHaveProperty('name');
    expect(validatePet({ ...validPet, name: '   ' })).toHaveProperty('name');
    expect(validatePet({ ...validPet, name: undefined })).toHaveProperty('name');
  });

  it('requires an animal type', () => {
    expect(validatePet({ ...validPet, animal_type: '' })).toHaveProperty('animal_type');
  });

  it('requires a category', () => {
    expect(validatePet({ ...validPet, category_id: '' })).toHaveProperty('category_id');
    expect(validatePet({ ...validPet, category_id: null })).toHaveProperty('category_id');
  });

  it('treats notes as optional (NULLABLE in the schema)', () => {
    expect(validatePet({ ...validPet, notes: '' })).toEqual({});
    expect(validatePet({ ...validPet, notes: undefined })).toEqual({});
    expect(validatePet({ ...validPet, notes: 'Feed twice a day.' })).toEqual({});
  });

  it('reports every missing required field at once', () => {
    const errors = validatePet({});
    expect(Object.keys(errors).sort()).toEqual(['animal_type', 'category_id', 'name']);
  });

  it('rejects an animal type outside the allowed set', () => {
    expect(validatePet({ ...validPet, animal_type: 'dragon' })).toHaveProperty('animal_type');
    for (const type of ANIMAL_TYPES) {
      expect(validatePet({ ...validPet, animal_type: type })).toEqual({});
    }
  });

  it('rejects a name longer than 60 characters', () => {
    expect(validatePet({ ...validPet, name: 'a'.repeat(60) })).toEqual({});
    expect(validatePet({ ...validPet, name: 'a'.repeat(61) })).toHaveProperty('name');
  });
});
