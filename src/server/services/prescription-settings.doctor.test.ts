import { describe, expect, it } from 'vitest';

import { ForbiddenError } from '../kernel';
import { assertDoctorBrandingAllowed } from './prescription-settings.service';

const ME = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const sig = { signature: { mimeType: 'image/png', dataBase64: 'iVBORw0KGgoAAAA' } };

describe('prescription setup for a doctor’s own login', () => {
  const doctor = { role: 'doctor', doctorId: ME };

  it('lets a doctor add or remove only their own signature', () => {
    expect(() => assertDoctorBrandingAllowed(doctor, ME, sig)).not.toThrow();
    expect(() => assertDoctorBrandingAllowed(doctor, ME, { signature: null })).not.toThrow();
    expect(() => assertDoctorBrandingAllowed(doctor, OTHER, sig)).toThrow(ForbiddenError);
  });

  it('keeps designation and registration number with the admin', () => {
    expect(() => assertDoctorBrandingAllowed(doctor, ME, { registrationNo: 'X1' })).toThrow(ForbiddenError);
    expect(() => assertDoctorBrandingAllowed(doctor, ME, { designation: 'HOD' })).toThrow(ForbiddenError);
  });

  it('leaves the admin in charge of every doctor', () => {
    expect(() => assertDoctorBrandingAllowed({ role: 'tenant_admin', doctorId: null }, OTHER, { ...sig, registrationNo: 'X1' })).not.toThrow();
    expect(() => assertDoctorBrandingAllowed({ role: 'receptionist', doctorId: null }, OTHER, sig)).toThrow(ForbiddenError);
  });
});
