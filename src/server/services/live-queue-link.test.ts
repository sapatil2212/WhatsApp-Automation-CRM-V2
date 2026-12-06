import { describe, expect, it } from 'vitest';

import { buildQueueBoard, patientView, type QueueAppointmentInput } from '@/lib/healthcare/live-queue';
import { parsePatientQueueKey, patientQueueKey, queueDisplayKey } from '@/lib/healthcare/queue-display-key';
import { buttonUrl, libraryFor, lintUtilityBody, mapVariables, readUrlButtons } from '@/lib/whatsapp/appointment-template-library';
import { dueStep, eventForStep, isPublicOrigin, messageFor } from './appointment-lifecycle';
import { appointmentValues, deliverAppointmentMessage, templateComponents, type DeliverDeps } from './appointment-notify';
import { isPublicSite } from './utility-template.service';

const MIN = 60_000;
const H = 60 * MIN;
const APPT = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('live queue link after booking (lifecycle step)', () => {
  const at = new Date('2026-12-10T05:00:00Z');
  const now = new Date('2026-12-08T10:00:00Z');
  const step = (over: Partial<Parameters<typeof dueStep>[0]>) =>
    dueStep({ status: 'scheduled', at, createdAt: new Date(now.getTime() - 5 * MIN), updatedAt: now, sent: { confirmation: 'x' }, now, queueLink: true, ...over });

  it('follows the confirmation, once', () => {
    expect(step({ sent: {} })).toBe('confirmation');
    expect(step({})).toBe('queue_link');
    expect(step({ sent: { confirmation: 'x', queue_link: 'x' } })).toBeNull();
    expect(eventForStep('queue_link')).toBe('queue_status');
  });

  it('waits a few minutes when the confirmation was sent elsewhere without a record', () => {
    expect(step({ sent: { confirmation: null }, createdAt: new Date(now.getTime() - 7 * H) })).toBe('queue_link');
    expect(step({ sent: { confirmation: null }, createdAt: new Date(now.getTime() - MIN) })).toBe('confirmation');
  });

  it('is not sent without a link, for old bookings, or for visits already under way', () => {
    expect(step({ queueLink: false })).toBeNull();
    expect(step({ createdAt: new Date(now.getTime() - 49 * H) })).toBeNull();
    expect(step({ consultationStarted: true })).toBeNull();
    expect(step({ status: 'cancelled' })).toBeNull();
  });

  it('never links to a dev or private origin', () => {
    expect(isPublicOrigin('https://app.chatnexgen.com')).toBe(true);
    for (const o of ['http://localhost:3002', 'http://127.0.0.1:3002', 'http://192.168.1.4:3002', 'http://clinic.test', '']) expect(isPublicOrigin(o)).toBe(false);
  });

  it('puts the link in the WhatsApp text', () => {
    const text = messageFor('queue_link', { patient: 'Rahul Sharma', clinic: 'SmileCare', doctor: 'Swapnil Patil', date: new Date('2026-12-10T00:00:00Z'), time: '10:30', token: 4, link: '', statusLink: 'https://x.example/queue/my/abc' });
    expect(text).toContain('https://x.example/queue/my/abc');
    expect(text).toContain('Rahul ji');
    expect(text).toContain('*4*');
  });
});

describe('queue status template', () => {
  const tpl = libraryFor('clinic').find((t) => t.event === 'queue_status')!;

  it('is a healthcare template that passes the utility checks', () => {
    expect(tpl).toBeDefined();
    expect(tpl.key).toBe('appointment_live_queue_status');
    expect(lintUtilityBody(tpl.bodyText, tpl.variables)).toEqual([]);
    expect(libraryFor('gym').some((t) => t.event === 'queue_status')).toBe(false);
    // Meta treats "token" as an OTP signal; the wording avoids it.
    expect(tpl.bodyText).not.toMatch(/token/i);
  });

  it('keeps the link out of the message text, in a "View live queue" button', () => {
    expect(tpl.bodyText).not.toMatch(/https?:|\{\{6\}\}/);
    expect(tpl.buttons).toEqual([expect.objectContaining({ type: 'URL', text: 'View live queue', path: '/queue/my/{{1}}', source: 'queue_link_key' })]);
    expect(buttonUrl(tpl.buttons![0], 'https://app.example.in/')).toBe('https://app.example.in/queue/my/{{1}}');
    // Stored JSON round-trips; junk is dropped.
    expect(readUrlButtons(JSON.parse(JSON.stringify([...tpl.buttons!, { type: 'QUICK_REPLY', text: 'x' }, null])))).toEqual(tpl.buttons);
  });

  it('fills name, clinic, date, queue no. and time, and the button with the link code', () => {
    const values = appointmentValues({ patientName: 'Priya', businessName: 'SmileCare', date: '2026-12-10', time: '10:30', token: 4, statusKey: 'KEY123' });
    const params = mapVariables(tpl.variables, values);
    expect(params).toEqual(['Priya', 'SmileCare', 'Thu, 10 Dec, 2026', '4', '10:30 AM']);
    expect(templateComponents(params, tpl.buttons, values)).toEqual({
      components: [
        { type: 'body', parameters: params.map((text) => ({ type: 'text', text })) },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'KEY123' }] },
      ],
      note: '\n\n[View live queue]',
    });
    expect(templateComponents(params, tpl.buttons, { ...values, queue_link_key: undefined })).toEqual({ error: expect.stringMatching(/no link/) });
    expect(templateComponents(params, null, values)).toEqual({ note: '' });
  });

  it('is sent outside the 24h window with the button value, and as text inside it', async () => {
    const row = { id: 't1', name: 'appointment_live_queue_status', language: 'en_US', status: 'Approved', isEnabled: true, version: 1, eventType: 'queue_status', variables: tpl.variables, bodyText: tpl.bodyText, buttons: tpl.buttons };
    const sent: Array<Record<string, unknown>> = [];
    const texts: string[] = [];
    const deps = (open: boolean): Partial<DeliverDeps> => ({
      windowOpen: async () => open,
      sendText: async (_t, _p, text) => (texts.push(text), true),
      findTemplates: async (_t, e) => (e === 'queue_status' ? [row] : []),
      sendTemplate: async (_t, input) => (sent.push(input), { whatsappMessageId: 'wamid.1' }),
      claim: async () => ({ id: 'log' }),
      finish: async () => undefined,
      recordInInbox: async () => undefined,
      alertTenant: () => undefined,
      sleep: async () => undefined,
    });
    const input = { tenantId: 't', appointmentId: 'a', contactId: 'c', phone: '919876543210', consent: true, event: 'queue_status' as const, eventKey: 'queue_link@x', text: 'Live queue: https://x/queue/my/KEY123', values: appointmentValues({ patientName: 'Priya', businessName: 'SmileCare', date: '2026-12-10', time: '10:30', token: 4, statusKey: 'KEY123' }) };
    expect(await deliverAppointmentMessage({ ...input, deps: deps(false) })).toMatchObject({ status: 'sent', channel: 'template' });
    expect(sent[0].components).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'button', parameters: [{ type: 'text', text: 'KEY123' }] })]));
    expect(await deliverAppointmentMessage({ ...input, deps: deps(true) })).toMatchObject({ status: 'sent', channel: 'text' });
    expect(texts[0]).toContain('/queue/my/KEY123');
  });

  it('is submitted only with a public https site address', () => {
    expect(isPublicSite('https://app.chatnexgen.com')).toBe(true);
    for (const o of ['http://app.chatnexgen.com', 'https://localhost:3002', 'http://localhost:3002', 'https://192.168.1.5', 'https://clinic.test', '']) expect(isPublicSite(o)).toBe(false);
  });
});

describe('patient link key', () => {
  it('opens only its own appointment and is not a screen key', () => {
    const key = patientQueueKey(APPT);
    expect(parsePatientQueueKey(key)).toBe(APPT);
    expect(parsePatientQueueKey(`1b4e28ba-2fa1-41d2-883f-0016d3cca427.${key.split('.')[1]}`)).toBeNull();
    // A waiting-room screen key for the same id is signed differently.
    expect(parsePatientQueueKey(queueDisplayKey(APPT, 0))).toBeNull();
    expect(parsePatientQueueKey('junk')).toBeNull();
  });
});

describe('patientView', () => {
  const slots = Array.from({ length: 8 }, (_, i) => ({ time: `${String(10 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`, minutes: 30 }));
  let n = 0;
  const appt = (time: string, over: Partial<QueueAppointmentInput> = {}): QueueAppointmentInput => ({
    id: `a${++n}`, time, status: 'scheduled', consultationStatus: null, token: null, patientName: `Person ${n} Surname`, createdAt: new Date(n * 1000), calledAt: null, ...over,
  });

  it('shows the patient where they stand, without other names', () => {
    const list = [appt('10:00', { status: 'completed' }), appt('10:30', { consultationStatus: 'in_progress' }), appt('11:00'), appt('11:30'), appt('12:00')];
    const board = buildQueueBoard({ date: '2026-12-10', now: { date: '2026-12-10', minutes: 11 * 60 + 15 }, slots, appointments: list });
    const v = patientView(board, list[4].id, 11 * 60 + 15);
    expect(v.you).toMatchObject({ token: 5, time: '12:00', state: 'waiting' });
    expect(v.nowServing).toBe(2);
    expect(v.ahead).toBe(2);
    expect(v.position).toBe(3);
    // Token 2 (10:30) is still in at 11:15 and token 3 was due at 11:00 → 15 min behind → 12:00 + 15.
    expect(v.delayMinutes).toBe(15);
    expect(v.expectedAt).toBe('12:15');
    expect(v.tokens.filter((t) => t.you).map((t) => t.token)).toEqual([5]);
    expect(JSON.stringify(v)).not.toMatch(/Person|a1|a2/);
  });

  it('tells the patient it is their turn, and gives no estimate on other days', () => {
    const list = [appt('10:00', { consultationStatus: 'in_progress' })];
    const today = buildQueueBoard({ date: '2026-12-10', now: { date: '2026-12-10', minutes: 600 }, slots, appointments: list });
    expect(patientView(today, list[0].id, 600)).toMatchObject({ you: { state: 'serving' }, position: null, ahead: 0, expectedAt: null });
    const later = [appt('11:00')];
    const future = buildQueueBoard({ date: '2026-12-12', now: { date: '2026-12-10', minutes: 600 }, slots, appointments: later });
    expect(patientView(future, later[0].id, 600)).toMatchObject({ when: 'future', position: 1, expectedAt: null });
  });
});

describe('configured live site for template links', () => {
  it('uses NEXT_PUBLIC_SITE_URL even on a dev server, ignoring placeholders', async () => {
    const { configuredSiteUrl } = await import('../site-origin');
    const before = process.env.NEXT_PUBLIC_SITE_URL;
    try {
      process.env.NEXT_PUBLIC_SITE_URL = 'https://chatnexgen.online/';
      expect(configuredSiteUrl()).toBe('https://chatnexgen.online');
      process.env.NEXT_PUBLIC_SITE_URL = 'https://your-domain.com';
      expect(configuredSiteUrl()).toBe('');
    } finally {
      process.env.NEXT_PUBLIC_SITE_URL = before;
    }
  });
});
