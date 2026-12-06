import { describe, expect, it } from 'vitest';

import { messageFor } from './appointment-lifecycle';
import { pickBusiness } from './review-links';

const base = { patient: 'Sandesh Gaikwad', clinic: 'SmileCare Dental & Implant Clinic', doctor: 'Riya Shah', date: new Date('2026-12-06T00:00:00Z'), time: '09:30', link: '' };

describe('thank-you message after a visit', () => {
  it('invites a Google review through the AI page and lists the social profiles', () => {
    const text = messageFor('completed', {
      ...base,
      reviewLink: 'https://chatnexgen.online/review/abc123',
      socials: [
        { label: 'Instagram', url: 'https://www.instagram.com/smilecare' },
        { label: 'Facebook', url: 'https://www.facebook.com/smilecare' },
      ],
    });
    expect(text).toContain('Thank you for visiting SmileCare Dental & Implant Clinic, Sandesh ji');
    expect(text).toContain('Dr. Riya Shah');
    expect(text).toContain('Google review');
    expect(text).toContain('https://chatnexgen.online/review/abc123');
    expect(text).toContain('• Instagram: https://www.instagram.com/smilecare');
    expect(text).toContain('• Facebook: https://www.facebook.com/smilecare');
    expect(text).toContain('rating from 1 to 5');
  });

  it('keeps the rating ask when there is no review page, and adds socials alone', () => {
    const plain = messageFor('completed', base);
    expect(plain).toContain('How was your experience? Reply with a rating from 1 to 5');
    expect(plain).not.toMatch(/https?:/);
    const social = messageFor('completed', { ...base, socials: [{ label: 'YouTube', url: 'https://youtube.com/@smilecare' }] });
    expect(social).toContain('Stay connected');
    expect(social).not.toContain('Google review');
  });
});

describe('which review business a clinic uses', () => {
  const b = (name: string, googleReviewUrl: string | null) => ({ name, googleReviewUrl });

  it('prefers a business with a Google link, named like the clinic', () => {
    const list = [b('Other Shop', 'https://g.page/r/1'), b('SmileCare Dental & Implant Clinic', 'https://g.page/r/2'), b('SmileCare Draft', null)];
    expect(pickBusiness(list, 'SmileCare Dental & Implant Clinic')?.googleReviewUrl).toBe('https://g.page/r/2');
    expect(pickBusiness(list, 'Unrelated')?.name).toBe('Other Shop');
    expect(pickBusiness([b('No link', null)], 'x')?.name).toBe('No link');
    expect(pickBusiness([], 'x')).toBeNull();
  });
});
