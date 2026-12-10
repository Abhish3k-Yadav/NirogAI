import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findClinicDoctor,
  getDoctorRoster,
} from '../src/services/doctors.ts';
import { buildSystemPrompt } from '../src/services/llm.ts';

function withRoster(value: string | undefined, callback: () => void) {
  const previous = process.env.DOCTOR_ROSTER_JSON;
  if (value === undefined) delete process.env.DOCTOR_ROSTER_JSON;
  else process.env.DOCTOR_ROSTER_JSON = value;
  try {
    callback();
  } finally {
    if (previous === undefined) delete process.env.DOCTOR_ROSTER_JSON;
    else process.env.DOCTOR_ROSTER_JSON = previous;
  }
}

test('requires a valid real roster and matches doctor names canonically', () => {
  withRoster(undefined, () => assert.deepEqual(getDoctorRoster(), []));
  withRoster(
    JSON.stringify([{ name: 'Dr. Kavita Rao', specialty: 'Cardiology' }]),
    () => {
      const roster = getDoctorRoster();
      assert.equal(findClinicDoctor('kavita rao', roster)?.name, 'Dr. Kavita Rao');
      assert.equal(
        findClinicDoctor('Dr. Kavita Rao** (Cardiology)', roster)?.name,
        'Dr. Kavita Rao'
      );
      assert.equal(
        findClinicDoctor('1. **Dr. Kavita Rao** (Cardiology)', roster)?.name,
        'Dr. Kavita Rao'
      );
      assert.equal(findClinicDoctor('Dr. Other Doctor', roster), undefined);
    }
  );
});

test('rejects malformed, duplicate, and incomplete roster entries', () => {
  withRoster('{bad json', () =>
    assert.throws(() => getDoctorRoster(), /valid JSON/)
  );
  withRoster(
    JSON.stringify([
      { name: 'Dr. Kavita Rao', specialty: 'Cardiology' },
      { name: 'Kavita Rao', specialty: 'Neurology' },
    ]),
    () => assert.throws(() => getDoctorRoster(), /duplicate/)
  );
  withRoster(
    JSON.stringify([{ name: 'Dr. Kavita Rao', specialty: '' }]),
    () => assert.throws(() => getDoctorRoster(), /2–100 characters/)
  );
});

test('prompt uses only the configured roster and honors Hindi selection', () => {
  const prompt = buildSystemPrompt('hi', [
    { name: 'Dr. Kavita Rao', specialty: 'Cardiology' },
  ]);
  assert.match(prompt, /NirogAI \(निरोग AI\)/);
  assert.match(
    prompt,
    /नमस्ते, मैं NirogAI हूँ। मैं स्वास्थ्य जानकारी और अपॉइंटमेंट में मदद कर सकता हूँ/
  );
  assert.match(prompt, /Reply in simple, natural Hindi using Devanagari/);
  assert.match(prompt, /Dr\. Kavita Rao: Cardiology/);
  assert.doesNotMatch(prompt, /Dr\. Meera Iyer/);

  const emptyPrompt = buildSystemPrompt('en', []);
  assert.match(emptyPrompt, /No clinic doctors are configured/);
});
