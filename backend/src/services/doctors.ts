export interface ClinicDoctor {
  name: string;
  specialty: string;
}

export function getDoctorRoster(): ClinicDoctor[] {
  const configuredRoster = process.env.DOCTOR_ROSTER_JSON?.trim();
  if (!configuredRoster) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(configuredRoster);
  } catch {
    throw new Error('DOCTOR_ROSTER_JSON must contain valid JSON.');
  }

  if (!Array.isArray(parsed) || parsed.length > 50) {
    throw new Error('DOCTOR_ROSTER_JSON must be an array of at most 50 doctors.');
  }

  const roster = parsed.map((entry, index): ClinicDoctor => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      !('name' in entry) ||
      !('specialty' in entry) ||
      typeof entry.name !== 'string' ||
      typeof entry.specialty !== 'string'
    ) {
      throw new Error(`Doctor entry ${index + 1} needs a name and specialty.`);
    }

    const name = entry.name.trim();
    const specialty = entry.specialty.trim();
    if (
      name.length < 2 ||
      name.length > 100 ||
      specialty.length < 2 ||
      specialty.length > 100
    ) {
      throw new Error(
        `Doctor entry ${index + 1} name and specialty must be 2–100 characters.`
      );
    }

    return { name, specialty };
  });

  const normalizedNames = roster.map((doctor) =>
    doctor.name.replace(/^dr\.?\s*/i, '').toLocaleLowerCase('en-IN')
  );
  if (new Set(normalizedNames).size !== normalizedNames.length) {
    throw new Error('DOCTOR_ROSTER_JSON must not contain duplicate doctors.');
  }

  return roster;
}

export function findClinicDoctor(
  name: string,
  roster: ClinicDoctor[] = getDoctorRoster()
): ClinicDoctor | undefined {
  const normalize = (value: string) =>
    value
      .trim()
      .replace(/^\s*(?:[•*-]|\d+[.)])\s*/, '')
      .replace(/\*\*|__|`/g, '')
      .replace(/\s*\([^)]*\)\s*$/, '')
      .replace(/^dr\.?\s*/i, '')
      .replace(/\s+/g, ' ')
      .toLocaleLowerCase('en-IN');
  const requestedName = normalize(name);
  return roster.find((doctor) => normalize(doctor.name) === requestedName);
}
